import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {randomUUID} from 'node:crypto';
import {toolsPipe} from './bridge.mjs';
import {selectModel} from './account.mjs';

export function threadClient({exe,cwd,env,model,disabled,instructions,playerContext,filename,tools,hearing,state,alerts,onUsage,onAutomatic,onAutomaticPhase,launch=spawn}){
    let effort,child,threadId,pending=0,turn,booting,closed=false;
    const requests=new Map(),queue=[];
    function heard(via){
        const sounds=hearing?.take();
        if(sounds?.length)console.log('CEM_HEARD',via,sounds.length,'groups');
        return sounds;
    }
    function step(t){
        t.progress=t.step=Date.now();t.reported=0;
    }
    const port=toolsPipe(tools.specs,async(name,args)=>{
        if(!turn||turn.cancelled||closed||turn.job.kind==='compact')throw Error('Turn ended');
        const t=turn,j=t.job;
        step(t);t.busy++;
        try{
            const result=await tools.call(name,args,j);
            if(turn!==t||t.job!==j||j.abort.signal.aborted)return result;
            const sounds=heard('result'),batch=alerts?.claim();
            // The job result already includes its current alerts.
            const events=name==='job'?undefined:batch?.events;
            if(sounds||events)result.observation={sounds,events};
            if(batch)result.delivery=batch;
            return result;
        }catch(e){
            console.log('CEM_TOOL_ERROR',name,Date.now()-t.step+'ms');
            throw e;
        }finally{t.busy--;step(t);}
    });
    const write=message=>child.stdin.write(JSON.stringify(message)+'\n');
    function request(method,params,ms=25000){
        return new Promise((resolve,reject)=>{
            const id=++pending;
            const timer=setTimeout(()=>{requests.delete(id);reject(Error('Timeout: '+method));},ms);
            requests.set(id,{resolve,reject,timer});
            write({id,method,params});
        });
    }
    function automaticPhase(active){
        if(!turn||turn.job.kind==='compact'||!!turn.autoActive===active)return;
        turn.autoActive=active;
        onAutomaticPhase?.(active);
    }
    function reset(err){
        automaticPhase(false);
        const prior=child;
        child=null;threadId=null;booting=null;
        prior?.kill();
        for(const r of requests.values()){clearTimeout(r.timer);r.reject(err);}
        requests.clear();
        if(turn){clearInterval(turn.timer);turn.job.abort.abort();turn.job.reject(err);turn=null;}
    }
    // A live model can have long gaps between tools. Only a silent stream is
    // a transport failure. Never read, store or log the model's private text.
    function tick(t){
        if(turn!==t||closed)return;
        const now=Date.now(),quiet=now-t.progress,gap=now-t.step;
        if(quiet>=120000){
            console.warn('CEM_STREAM_TIMEOUT','silent_ms='+quiet,'since_tool_or_input_ms='+gap);
            reset(Error('Codex stream silent for two minutes'));void pump();return;
        }
        if(gap>=(t.reported+1)*30000){
            t.reported++;
            console.log('CEM_PROGRESS','gap_ms='+gap,'silent_ms='+quiet,'queued='+queue.length,'tool_active='+!!t.busy);
        }
        if(!t.id||t.cancelled||t.busy||t.sending||t.job.kind==='compact')return;
        if(state?.().paused)return;
        const batch=alerts?.claim();
        if(!batch)return;
        const update={event:'observation',event_id:t.job.id,sounds:heard('live'),events:batch.events};
        t.sending=true;
        request('turn/steer',{threadId,expectedTurnId:t.id,input:[{type:'text',text:JSON.stringify(update)}]}).then(()=>{
            batch?.accept();
            console.log('CEM_OBSERVATION','alert','gap_ms='+gap);
        }).catch(()=>{batch?.retry();console.log('CEM_OBSERVATION expired');}).finally(()=>{t.sending=false;});
    }
    function onMessage(line){
        let msg;
        try{msg=JSON.parse(line);}catch{return;}
        if(msg.id!=null){
            if(msg.method){ // Never approve an external operation from the game.
                write({id:msg.id,error:{code:-32601,message:'No client tools or approvals'}});return;
            }
            const r=requests.get(msg.id);
            if(!r)return;
            requests.delete(msg.id);clearTimeout(r.timer);
            if(msg.error)r.reject(Error(String(msg.error.message).slice(0,240)));
            else r.resolve(msg.result);
            return;
        }
        const p=msg.params;
        if(!turn||p?.threadId!==threadId)return;
        if(msg.method==='turn/started'){turn.id=p.turn.id;turn.progress=Date.now();if(turn.cancelled)stopTurn(turn);else steer();return;}
        if(p.turnId&&p.turnId!==turn.id)return;
        if(!turn.cancelled&&p.turnId&&msg.method.startsWith('item/')){
            turn.progress=Date.now();
        }
        if(msg.method==='thread/tokenUsage/updated'&&turn.job.kind!=='compact'&&!turn.cancelled){
            onUsage?.(p.tokenUsage);
        }
        if(msg.method==='item/started'&&p.item?.type==='contextCompaction')automaticPhase(true);
        if(msg.method==='item/completed'&&p.item.type==='contextCompaction'){
            automaticPhase(false);
            turn.compacted=true;
            if(turn.job.kind!=='compact'){
                console.log('CEM_COMPACT automatic');
                if(queue[0]?.kind==='compact'&&queue[0].data?.bed)queue.shift().resolve(true);
                onAutomatic?.();
            }
        }
        if(msg.method!=='turn/completed'||p.turn.id!==turn.id)return;
        automaticPhase(false);
        const t=turn;turn=null;clearInterval(t.timer);
        const job=t.job;
        try{
            if(t.cancelled||closed)job.resolve();
            else if(p.turn.status!=='completed')throw Error(p.turn.error?.message||p.turn.status);
            else if(job.kind==='compact'){
                if(!t.compacted)throw Error('No compaction event');
                job.resolve(true);
            }else{
                // Only live tool calls can have effects. Never interpret final text.
                if(t.steered&&!job.acted&&!job.retry&&(t.steerFailed||t.steering)){
                    job.retry=true;queue.unshift(job);
                }else {job.abort.abort();job.resolve({calls:job.calls||[],acted:job.acted});}
            }
        }catch(e){job.reject(e);}
        void pump();
    }
    async function boot(){
        await port.ready;
        const configPath=path.join(env.CODEX_HOME||path.join(env.USERPROFILE,'.codex'),'config.toml');
        const cfg=fs.existsSync(configPath)?fs.readFileSync(configPath,'utf8'):'';
        const servers=[...cfg.matchAll(/^\s*\[mcp_servers\.["']?([\w-]+)/gm)].map(m=>m[1]);
        const args=['app-server','--stdio','-c','approval_policy="never"','-c','sandbox_mode="read-only"',
            '-c','model_provider="openai"','-c','forced_login_method="chatgpt"','-c','web_search="disabled"','-c','project_doc_max_bytes=0',
            ...disabled.flatMap(f=>['--disable',f]),...[...new Set(servers)].flatMap(k=>['-c','mcp_servers.'+k+'.enabled=false'])];
        args.push('-c',port.config);
        const p=child=launch(exe,args,{cwd,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
        const lost=()=>{if(child===p)reset(Error('Codex connection ended'));};
        p.once('close',lost);p.once('error',lost);p.stdin.on('error',lost);p.stderr.resume();
        readline.createInterface({input:p.stdout}).on('line',line=>{if(child===p)onMessage(line);});
        await request('initialize',{clientInfo:{name:'cem_minecraft',title:'Cem',version:'1.0.0'},capabilities:{experimentalApi:true}});
        write({method:'initialized',params:{}});
        const {account}=await request('account/read',{refreshToken:false});
        if(account?.type!=='chatgpt')throw Error('Cem requires ChatGPT sign-in.');
        const models=await request('model/list',{includeHidden:false,limit:100});
        ({model,effort}=selectModel(models.data,model));
        const saved=fs.existsSync(filename)?JSON.parse(fs.readFileSync(filename,'utf8')).threadId:null;
        const params={model,cwd,sandbox:'read-only',approvalPolicy:'never',useSearchMcp:false,
            developerInstructions:instructions,config:{model_reasoning_effort:effort,web_search:'disabled',project_doc_max_bytes:0}};
        if(saved&&!/^[a-f0-9-]{36}$/i.test(saved))throw Error('Invalid Minecraft thread record');
        let result,forked=false;
        if(saved){
            try{
                result=await request('thread/resume',{...params,threadId:saved,excludeTurns:true});
            }catch(e){
                // One explicitly requested recovery for a matching saved session. Never take over another writer.
                if(saved!==process.env.CEM_RECOVER_LOCKED_THREAD||!e.message.includes('already has an active writer'))throw e;
                result=await request('thread/fork',{...params,threadId:saved,ephemeral:false,excludeTurns:true});
                forked=true;
            }
        }else result=await request('thread/start',{...params,ephemeral:false,allowProviderModelFallback:false});
        if(result.model!==model||result.approvalPolicy!=='never'||result.sandbox?.type!=='readOnly')throw Error('Unexpected Codex thread settings: '+JSON.stringify([result.model,result.approvalPolicy,result.sandbox?.type]));
        threadId=result.thread.id;
        if(forked){
            if(threadId===saved||!/^[a-f0-9-]{36}$/i.test(threadId))throw Error('Unexpected recovery identity');
            if(JSON.parse(fs.readFileSync(filename,'utf8')).threadId!==saved)throw Error('Session changed during recovery');
            const tmp=filename+'.'+threadId+'.tmp';
            fs.copyFileSync(filename,filename+'.before-'+threadId,fs.constants.COPYFILE_EXCL);
            fs.writeFileSync(tmp,JSON.stringify({threadId}),{flag:'wx'});
            fs.renameSync(tmp,filename);
        }else if(saved&&threadId!==saved)throw Error('Unexpected resume identity');
        if(!saved)fs.writeFileSync(filename,JSON.stringify({threadId}),{flag:'wx'});
        console.log('CEM_THREAD',model,forked?'forked':saved?'resumed':'created','threadEffort='+result.reasoningEffort,'turnEffort='+effort);
    }
    async function start(){
        if(closed)throw Error('Thread closed');
        if(threadId)return;
        if(!booting)booting=boot().catch(e=>{reset(e);throw e;});
        return booting;
    }
    async function sendInput(method,params,j){
        const batch=alerts?.claim();
        try{
            const input=[{type:'text',text:JSON.stringify({...j.data,event:j.kind,event_id:j.id,events:batch?.events,sounds:heard('event')})}];
            const result=await request(method,{...params,input});
            batch?.accept();return result;
        }catch(e){batch?.retry();throw e;}
    }
    function steer(){
        const t=turn;
        if(!t?.id||t.cancelled||t.job.kind==='compact'||queue[0]?.kind!=='conversation'||t.steering)return;
        const old=t.job;
        const latest=queue.shift();
        t.job=latest;t.steered=true;t.steering=true;t.steerFailed=false;step(t);
        old.abort.abort();old.resolve();
        sendInput('turn/steer',{threadId,expectedTurnId:t.id},latest).then(()=>{
            console.log('CEM_STEER accepted');
        }).catch(()=>{t.steerFailed=true;console.log('CEM_STEER pending retry');}).finally(()=>{t.steering=false;if(turn===t)steer();});
    }
    async function pump(){
        if(!queue.length||closed)return;
        if(turn){steer();return;}
        try{await start();}catch(e){for(const j of queue.splice(0))j.reject(e);return;}
        if(turn||!queue.length||closed)return;
        const job=queue.shift();
        const t=turn={job,id:null,busy:0};
        step(t);
        t.timer=setInterval(()=>tick(t),1000);
        try{
            if(job.kind==='compact')await request('thread/compact/start',{threadId});
            else{
                // Only the application's fixed controls belong here. All game
                // observations and speech continue through the event input.
                const additionalContext=playerContext?{cem_controls:{kind:'application',value:playerContext}}:undefined;
                const r=await sendInput('turn/start',{threadId,model,effort,additionalContext},job);
                console.log('CEM_STARTED',job.kind,model,'effort='+effort);
                if(turn===t){t.id=r.turn.id;if(t.cancelled)stopTurn(t);else steer();}
            }
        }catch(e){
            if(turn===t){automaticPhase(false);clearInterval(t.timer);turn=null;t.job.reject(e);void pump();}
        }
    }
    function submit(kind,data,scope){
        return new Promise((resolve,reject)=>{
            if(closed){reject(Error('Thread closed'));return;}
            const j={kind,data,scope,resolve,reject,abort:new AbortController(),id:randomUUID().slice(0,8)};
            j.queuedAt=Date.now();
            if(kind==='compact'&&data?.bed){
                // A planner turn can span the entire night. Yield it now,
                // preserving pending messages and waiting for turn/completed.
                queue.unshift(j);
                if(turn&&turn.job.kind!=='compact')stopTurn(turn);
            }else queue.push(j);
            void pump();
        });
    }
    function stopTurn(t){
        t.cancelled=true;t.job.abort.abort();
        if(t.id&&!t.interruptSent){
            t.interruptSent=true;
            request('turn/interrupt',{threadId,turnId:t.id}).catch(()=>{});
        }
    }
    function interrupt(){
        for(const j of queue.splice(0))j.resolve();
        if(turn&&turn.job.kind!=='compact')stopTurn(turn);
    }
    async function close(){
        if(closed)return;
        automaticPhase(false);
        closed=true;interrupt();port.close();
        const p=child;
        if(!p)return;
        if(threadId)await request('thread/unsubscribe',{threadId},1600).catch(()=>{});
        p.stdin.end();
        if(p.exitCode===null){
            const guard=setTimeout(()=>p.kill(),1200);
            await new Promise(resolve=>p.once('close',resolve));
            clearTimeout(guard);
        }
    }
    return {submit,interrupt,close,start};
}
