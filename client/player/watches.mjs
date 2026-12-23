import {sense} from './sight.mjs';
import {runScript} from './scripts.mjs';
import {localEvents,subscription} from './reflexes.mjs';
import {daybook} from './daybook.mjs';

// The saved records contain only configuration. Loaded entities, transient
// trigger state and script workers belong to this connection alone.
const interval={entity_near:175,crosshair:175,visible_block:650,skill:4000};
const key=(hit,dimension)=>dimension+'/'+(hit.id??[hit.position.x,hit.position.y,hit.position.z].join(','));
export function watchManager({bot,life,current,library,save,wake,onReaction,available=()=>true,now=Date.now}){
    const states=new Map();
    const persistent=life.watches??=[];
    const history=daybook(bot,life,save);
    const all=()=>[...persistent,...(current()?.watches||[])];
    let closed=false,workerBusy=false,terrainRevision=0;
    const enabled=()=>!closed&&available()&&!life.paused&&bot.health>0&&!bot.isSleeping&&!!bot.entity?.position;
    const events=localEvents({bot,all,now,enabled,async launch(w,event,valid){
        if(!valid())return false;
        const s=states.get(w)??{};
        states.set(w,s);
        const b=w.reaction;
        if(!b||!onReaction){s.last=event;wake(event);return true;}
        try{
            const binding=b.follow?{...b,version:library.read(b.skill)?.id}:b;
            const status=await onReaction(binding,event,()=>valid()&&w.reaction===b);
            if(!valid())return true;
            if(!status?.id)return false;
            s.last={...event,reaction:status};s.count=(s.count??0)+1;
            console.log('CEM_REFLEX',w.name,event.kind,status.id,'latency_ms='+Math.max(0,now()-event.at));
            wake(s.last);
        }catch(error){
            if(valid())wake({watch:w.name,reactionError:String(error.message).slice(0,160)});
        }
        return true;
    }});
    const changed=()=>{terrainRevision++;};
    const updates=['blockUpdate','chunkColumnLoad','chunkColumnUnload'];
    for(const name of updates)bot.on?.(name,changed);
    function scan(w,s,at){
        if(w.kind!=='visible_block')return sense(bot,w);
        // Most frames in a stationary build or conversation have exactly the
        // same eye position. Reuse the sweep until position or terrain changes.
        const {position:p,eyeHeight}=bot.entity;
        const view=[bot.game.dimension,p.x,p.y,p.z,eyeHeight,terrainRevision].join('/');
        if(view!==s.view||at>=s.refresh){
            s.hits=sense(bot,w);s.view=view;s.refresh=at+5000;
        }
        return s.hits;
    }
    function discard(w){
        const state=states.get(w);
        state?.controller?.abort();states.delete(w);
        for(const list of [persistent,current()?.watches]){
            if(!list)continue;
            const i=list.indexOf(w);
            if(i>=0)list.splice(i,1);
        }
    }
    function list(){
        return all().map(w=>({...w,active:w.kind==='event'?enabled():!!states.get(w)?.active,
            ...(w.kind==='event'?{runs:states.get(w)?.count??0}:{}),latest:states.get(w)?.last??null}));
    }
    function subscribe(options){
        const old=all().find(w=>w.name===options.name);
        if(!old&&all().length>=12)throw Error('Remove an old watch first (12 maximum)');
        const w=subscription(options,library);
        if(old)discard(old);
        persistent.push(w);save();
        return w;
    }
    function remove(name){
        const old=all().find(w=>w.name===name);
        if(!old)throw Error('No active watch by that name');
        discard(old);save();return {removed:name};
    }
    function bind({name,skill,policy,args_json}){
        const w=all().find(v=>v.name===name);
        if(!w)throw Error('Register a watch first.');
        if(policy==='notify')delete w.reaction;
        else{
            if(!['idle','interrupt'].includes(policy))throw Error('Choose idle, interrupt or notify.');
            const entry=library.read(skill);
            if(!skill||!entry?.code)throw Error('Choose a saved skill.');
            if(typeof args_json!=='string'||args_json.length>1024)throw Error('Use compact JSON arguments.');
            const args=JSON.parse(args_json);
            if(!args||typeof args!=='object'||Array.isArray(args))throw Error('Supply an argument object.');
            w.reaction={skill,version:entry.id,policy,args};
        }
        const s=states.get(w);
        s?.controller?.abort();states.delete(w);
        save();return {watch:name,skill:w.reaction?.skill,policy,version:w.reaction?.version};
    }
    function install({name,kind,targets,radius,scope,skill,args_json,reason}){
        if(!/^[a-zA-Z][\w.-]{0,43}$/.test(name)||typeof name!=='string')throw Error('Use a short unique watch name');
        if(!['persistent','project','once'].includes(scope))throw Error('Choose project, persistent or once');
        const g=current();
        if(scope==='project'&&!g)throw Error('Set a project first or choose another scope.');
        const old=all().find(w=>w.name===name);
        if(!old&&all().length>=12)throw Error('Remove an old watch first (12 maximum)');
        const w={name,kind,scope,reason:String(reason||'').trim().slice(0,145)};
        if(kind==='skill'){
            const item=library.read(skill);
            if(!item?.code)throw Error('Save the predicate as a named skill first');
            if(all().filter(x=>x.kind==='skill'&&x!==old).length>=3)throw Error('Up to three background predicates');
            if(typeof args_json!=='string'||args_json.length>1024)throw Error('Use a compact JSON argument object');
            const args=JSON.parse(args_json);
            if(!args||typeof args!=='object'||Array.isArray(args))throw Error('Supply an argument object');
            Object.assign(w,{skill,version:item.id,args});
        }else{
            Object.assign(w,{targets,radius});
            // Validate names with the active game registry before saving.
            const initial=sense(bot,w);
            if(old&&JSON.stringify(old)===JSON.stringify(w))return {registered:name,matching:initial,unchanged:true};
        }
        if(old)discard(old);
        (scope==='project'?(g.watches??=[]):persistent).push(w);
        save();
        console.log('CEM_WATCH_SET',name,kind,scope);
        return {registered:name,scope,kind,firstCheck:'next tick'};
    }
    function emit(w,state,hits,at){
        state.errors=0;
        const found=new Map(hits.map(h=>[w.kind==='skill'?'condition':key(h,bot.game.dimension),h]));
        // A brief head turn, a vibration at the radius or a single missed
        // frame should not turn one encounter into many conversations.
        for(const [id,time] of state.seen)if(!found.has(id)&&at-time>=2000)state.seen.delete(id);
        state.active=found.size>0;
        const added=[];
        for(const [id,hit] of found){
            if(state.seen.has(id))state.seen.set(id,at);
            else if(at>=state.nextAlert){state.seen.set(id,at);added.push(hit);}
        }
        if(!added.length)return;
        const event={watch:w.name,kind:w.kind,reason:w.reason,at,dimension:bot.game.dimension,matches:added.slice(0,4)};
        state.last=event;
        state.nextAlert=at+(w.kind==='entity_near'?1500:8000);
        if(w.scope==='once'){discard(w);save();}
        console.log('CEM_WATCH_HIT',w.name,w.kind);
        const binding=w.reaction;
        if(!binding||!onReaction){wake(event);return;}
        const valid=()=>!closed&&!life.paused&&bot.health>0&&!bot.isSleeping&&event.dimension===bot.game.dimension&&
            w.reaction===binding&&(w.scope==='once'||all().includes(w));
        void Promise.resolve().then(()=>valid()?onReaction(binding,event,valid):null)
            .then(status=>{if(status&&valid())wake({...event,reaction:status});})
            .catch(err=>{if(valid())wake({...event,reactionError:String(err.message).slice(0,160)});});
    }
    function failed(w,state,e){
        if(states.get(w)!==state)return;
        state.due=now()+5000;
        if(++state.errors>=3){
            discard(w);save();
            wake({watch:w.name,disabled:true,error:String(e.message).slice(0,160)});
        }
    }
    async function predicate(w,state){
        workerBusy=true;
        const ctl=state.controller=new AbortController(),report=[];
        const dimension=bot.game.dimension;
        try{
            // The job VM enforces read-only access even in nested saved skills.
            const code='const v=await use('+JSON.stringify(w.version)+',args);return {match:!!v,value:v??null};';
            await runScript(bot,null,code,{book:library,args:w.args,survey:true,predicate:true,signal:ctl.signal,report});
            if(ctl.signal.aborted||closed||dimension!==bot.game.dimension||life.paused||states.get(w)!==state||!all().includes(w))return;
            const value=JSON.parse(report.at(-1));
            emit(w,state,value.match?[{value:JSON.stringify(value.value).slice(0,420)}]:[],now());
        }catch(e){if(!ctl.signal.aborted)failed(w,state,e);}
        finally{workerBusy=false;state.controller=null;}
    }
    function reset(){
        events.reset();
        for(const state of states.values())state.controller?.abort();
        states.clear();
    }
    function tick(){
        if(!enabled())return;
        events.tick();
        const active=all(),at=now();
        for(const [w,s]of states)if(!active.includes(w)){
            s.controller?.abort();states.delete(w);
        }
        for(const w of active){
            if(w.kind==='event')continue;
            if(!states.has(w))states.set(w,{due:0,seen:new Map(),nextAlert:0,errors:0});
            const s=states.get(w);
            if(s.due>at||w.kind==='skill'&&workerBusy)continue;
            s.due=at+interval[w.kind];
            if(w.kind==='skill'){void predicate(w,s);continue;}
            try{emit(w,s,scan(w,s,at),at);}catch(e){failed(w,s,e);}
        }
    }
    return {install,subscribe,bind,remove,list,tick,reset,finished:history.finished,review:history.review,close(){
        closed=true;events.close();history.close();reset();
        for(const name of updates)bot.off?.(name,changed);
    }};
}
