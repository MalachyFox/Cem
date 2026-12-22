import fs from 'node:fs';
import path from 'node:path';

export function journal(dir){
    const file=path.join(dir,'journal.json');
    const state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{entries:{},decisions:0};
    let sleeping,compact,busy=false,retryAfter=0;
    function save(){
        fs.writeFileSync(file+'.tmp',JSON.stringify(state,null,2));
        fs.renameSync(file+'.tmp',file);
    }
    async function consolidate(trigger){
        // One turn can span hundreds of tool calls, even across a night.
        if(!compact||busy||Date.now()<retryAfter)return;
        busy=true;
        try{
            const n=state.decisions;
            state.pendingBreak=trigger;
            save();
            if(await compact(trigger)){
                state.decisions=Math.max(0,state.decisions-n);
                delete state.pendingBreak;
                state.lastCompaction={trigger,time:new Date().toISOString()};
                save();console.log('CEM_COMPACT',trigger);
            }
        }catch(e){retryAfter=Date.now()+120000;console.error('Memory consolidation:',e.message);}
        finally{busy=false;}
    }
    function attach(bot,fn){
        compact=fn;
        if(state.pendingBreak)void consolidate(state.pendingBreak);
        bot.on('sleep',()=>{sleeping={day:bot.time.day,night:bot.time.timeOfDay>=12500};});
        bot.on('wake',()=>{
            const before=sleeping;sleeping=null;
            if(!before?.night)return;
            // Wake can arrive before the morning time update.
            setTimeout(()=>{
                if(bot.time.day>before.day&&bot.time.timeOfDay<2000&&!bot.isSleeping)void consolidate('bed');
            },1800).unref();
        });
        bot.on('death',()=>{sleeping=null;});
    }
    function record(change){
        const key=String(change?.key||'').toLowerCase().replace(/\s+/g,'_');
        const fact=String(change?.fact||'').replace(/[\x00-\x1f\x7f§]/g,' ').trim().slice(0,240);
        if(change){
            if(!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(key)||!fact||key==='constructor'||key==='prototype')return false;
            if(fact==='<forget>')delete state.entries[key];
            else if(!/https?:|@|[0-9]{9,}|token=|password|api.key|secret|[<>{}]/i.test(fact)){
                state.entries[key]={fact,updated:Date.now()};
            }else return false;
        }
        if(!change)state.decisions++;
        save();
        if(state.decisions>=60)void consolidate('fallback');
        return true;
    }
    function recall(input){
        const words=new Set([input.message,input.speaker,input.current?.goal].join(' ').toLowerCase().match(/[a-z0-9]{2,}/g)||[]);
        const entries=Object.entries(state.entries);
        const score=([key,e])=>
            (key+' '+e.fact).toLowerCase().split(/[^a-z0-9]+/).filter(w=>words.has(w)).length*3;
        return Object.fromEntries(entries.sort((a,b)=>score(b)-score(a)||b[1].updated-a[1].updated)
            .slice(0,20).map(([key,e])=>[key,e.fact]));
    }
    function usage(report){
        // The cumulative session total counts the same context many times.
        const used=report?.last?.totalTokens,limit=report?.modelContextWindow;
        if(Number.isSafeInteger(used)&&Number.isSafeInteger(limit)&&limit>0&&used>=0.75*limit)
            void consolidate('context');
    }
    return {attach,record,recall,usage};
}
