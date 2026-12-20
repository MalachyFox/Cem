import test from 'node:test';
import assert from 'node:assert/strict';
import {runScript,survey} from './scripts.mjs';
import {readFields} from './observations.mjs';
import {body} from './body.mjs';
import {getTerrain} from './world.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
import {skillBook,gameTools} from './tools.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const fixture=()=>{
    const controls=[];
    const bot={food:18,health:19,output:'',interrupt_code:false,time:{day:37,timeOfDay:6000},
        entity:{position:{x:2,y:59,z:7}},get inventory(){throw Error('unexpected inventory read');},
        clearControlStates(){controls.push('cleared');},setControlState(k,b){controls.push([k,b]);}};
    return {bot,controls};
};
test('batched fresh time and day',()=>{
    const {bot}=fixture();
    const d=readFields(bot,['time','day']);
    assert.equal(d.time.clock,'12:00');assert.equal(d.day.ordinal,38);
    bot.time.timeOfDay=18000;
    assert.equal(readFields(bot,['time']).time.clock,'00:00');
    assert.throws(()=>readFields(bot,['constructor']));
});
test('concurrent surveys do not block speech, short reads or a movement job',async()=>{
    const {bot}=fixture(),calls=[],started=[],release={};
    const scan=(_,code)=>new Promise(resolve=>{started.push(code);release[code]=resolve;});
    const tools=gameTools(bot,()=>null,{},async name=>{calls.push(name);return {accepted:true};},null,scan);
    const turn={abort:new AbortController(),id:'now'};
    const call=(name,args={})=>tools.call(name,{...args,event_id:turn.id},turn);
    try{
        const surveys=['a','b','c'].map(code=>call('survey',{code}));
        const answers=await Promise.all([call('say',{text:'Here!'}),call('read_world',{fields:['day']}),call('navigate')]);
        assert.deepEqual(started,['a','b']);
        assert.deepEqual(calls,['say','navigate']);
        assert.equal(answers[1].data.day.index,37);
        const inspected=turn.inspected;
        release.b('second');await surveys[1];await sleep(0);
        assert.deepEqual(started,['a','b','c']);
        release.c('third');await surveys[2];
        const latest=turn.inspected;
        release.a('first');
        const results=await Promise.all(surveys);
        assert.deepEqual(results.map(r=>r.data.result),['first','second','third']);
        assert.ok(latest>=inspected);
        assert.equal(turn.inspected,latest);
    }finally{tools.close();}
});
test('steering cancels obsolete survey work including pending reads',async()=>{
    const {bot}=fixture(),started=[],release=[];
    const tools=gameTools(bot,()=>null,{},()=>{},null,(_,code)=>new Promise(r=>{started.push(code);release.push(r);}));
    const turn={abort:new AbortController(),id:'old'};
    try{
        const answers=Promise.allSettled(['a','b','c'].map(code=>tools.call('survey',{code},turn)));
        await sleep(0);turn.abort.abort();for(const r of release)r('late');
        assert.ok((await answers).every(r=>r.status==='rejected'&&/cancelled/.test(r.reason.message)));
        assert.deepEqual(started,['a','b']);assert.equal(turn.inspected,undefined);
    }finally{tools.close();}
});
test('surveys cannot take movement controls, alter job output or access the host',async()=>{
    const {bot,controls}=fixture();
    assert.equal(await survey(bot,'return [bot.food,typeof process,typeof require,typeof fetch]'),'[18,"undefined","undefined","undefined"]');
    await assert.rejects(survey(bot,'bot.setControlState("forward",true)'),/Read-only/);
    await assert.rejects(survey(bot,'bot.clearControlStates()'),/Read-only/);
    await assert.rejects(survey(bot,'checkpoint({})'),/checkpoint/);
    assert.equal(bot.output,'');assert.deepEqual(controls,[]);
});
test('one body, concurrent read, callback checkpoint and interrupt',async()=>{
    const {bot,controls}=fixture();
    const progress=[];
    const done=runScript(bot,'Scout','bot.setControlState("forward",true);checkpoint({step:1});await bot.waitForTicks(80);bot.swingArm();',{checkpoint:s=>progress.push(s)});
    for(let i=0;i<60&&!progress.length;i++)await sleep(35);
    assert.equal(progress[0],'{"step":1}');
    assert.equal(await survey(bot,'return world.getDay(bot).index'), '37');
    assert.deepEqual(controls,[['forward',true]]);
    bot.interrupt_code=true;
    await done;assert.deepEqual(controls.at(-1),'cleared');
});
test('unknown terrain stays unknown and survey size is bounded',()=>{
    const bot={world:{getColumn:()=>null},entity:{position:{floored:()=>({x:16,z:16})}}};
    assert.equal(getTerrain(bot,2).rows.flat().filter(v=>v===null).length,25);
    assert.throws(()=>getTerrain(bot,60));
});
test('game actions limited to the player interface',()=>{
    const motor=body({isIdle:()=>true},null,()=>{},()=>{});
    for(const action of ['restart','attack','setMode','__proto__','execute','say']){
        assert.throws(()=>motor.start({action,params_json:'{}'},'Scout',{}),/valid body/);
    }
});
test('skills survive a reopen, call each other, and keep previous versions',async()=>{
    const folder=fs.mkdtempSync(path.join(os.tmpdir(),'cem-library-'));
    try{
        const {bot,controls}=fixture(),library=skillBook(folder);
        const first=library.save('count','return args.n+1;','test','counter');
        library.save('call another skill','return (await use("counter",{n:args.n}))*2;','test','twice');
        assert.equal(await survey(bot,'return await use("twice",{n:4});',null,skillBook(folder)),'10');
        library.save('count','return args.n+2;','test','counter');
        const reopened=skillBook(folder);
        assert.equal(await survey(bot,'return await use("twice",{n:4});',null,reopened),'12');
        assert.equal(await survey(bot,'return await use("'+first+'",{n:4});',null,reopened),'5');
        reopened.save('move','bot.setControlState("jump",true);','test','jump');
        await assert.rejects(survey(bot,'await use("jump");',null,reopened),/Read-only/);
        assert.deepEqual(controls,[]);
    }finally{fs.unlinkSync(path.join(folder,'player-skills.json'));fs.rmdirSync(folder);}
});
test('a superseded event cannot speak or move the player',async()=>{
    const {bot}=fixture();
    let effects=0;
    const tools=gameTools(bot,()=>null,{},()=>{effects++;});
    try{
        const t={abort:new AbortController(),id:'current'};
        await assert.rejects(tools.call('say',{event_id:'old',text:'old'},t),/Stale/);
        await tools.call('say',{event_id:'current',text:'ok'},t);
        t.abort.abort();
        await assert.rejects(tools.call('navigate',{event_id:'current'},t),/ended/);
        assert.equal(effects,1);
    }finally{tools.close();}
});
test('overlapping terrain samples stay cheap and body jobs see their own edits',async()=>{
    const {bot}=fixture();
    let count=0,kind='grass_block';
    bot.blockAt=position=>{count++;return {name:kind,position};};
    bot.swingArm=()=>{kind='air';};
    const code='let n=0;for(let z=0;z<15;z++)for(let x=0;x<15;x++)for(let i=0;i<4;i++)for(let k=0;k<4;k++)for(let h=0;h<5;h++)if(bot.blockAt(new Vec3(x+i,h,z+k)).name==="grass_block")n++;return n;';
    assert.equal(await survey(bot,code),'18000');
    assert.equal(count,18*18*5);
    await runScript(bot,'Scout','const p=new Vec3(0,0,0); for(let i=0;i<1220;i++)if(bot.blockAt(p).name!=="grass_block")throw Error("wrong block");bot.swingArm();if(bot.blockAt(p).name!=="air")throw Error("stale");');
    assert.equal(await survey(bot,'return bot.blockAt(new Vec3(0,0,0)).name'),'air');
    await assert.rejects(runScript(bot,null,code,{survey:true,predicate:true,report:[]}),/48 game reads/);
});
test('no planner wait tool or timed job query',async()=>{
    const {bot}=fixture();
    const state={current:{running:{id:'moving'}},alerts:[]};
    const tools=gameTools(bot,()=>state,{},()=>assert.fail('unexpected action'));
    const turn={abort:new AbortController(),id:'now'};
    try{
        assert.equal(tools.specs.some(s=>s.name==='wait'),false);
        assert.deepEqual(tools.specs.find(s=>s.name==='job').inputSchema.properties,{});
        assert.equal((await tools.call('job',{},turn)).data.current.running.id,'moving');
        await assert.rejects(tools.call('wait',{seconds:30},turn));
    }finally{tools.close();}
});
test('an earlier recipe warning does not mark an executed floor job as failed',async()=>{
    const {bot}=fixture();
    for(const success of [true,false]){
        const actions={cancelResume(){},runAction:async()=>({success,interrupted:false,timedout:false,
            message:'Not enough logs for 16 crafts, crafted 6. Placed all 16 floor blocks.'})};
        const entry=await new Promise(resolve=>{
            const motor=body({bot,isIdle:()=>true,actions},{save:()=>1},()=>{},(_,result)=>resolve(result));
            motor.start({action:'run',params:{code:'return 1'}},'Scout',{});
        });
        assert.equal(entry.failed,!success);
    }
});
