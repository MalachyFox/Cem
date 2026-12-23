import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import {setImmediate as flush} from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {threadClient} from './thread.mjs';
import {signals} from './signals.mjs';

async function fixture(t,hooks={}){
    t.mock.timers.enable({apis:['setInterval','Date'],now:1000000});
    const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'cem-clock-')),filename=path.join(cwd,'thread.json');
    const model='gpt-6.3-astra',s={current:{running:null}},sent=[],methods=[];
    let sounds,controls;
    const hearing={pending:()=>!!sounds,take:()=>{const value=sounds;sounds=undefined;return value;}};
    const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),exitCode:0});
    const reply=msg=>proc.stdout.write(JSON.stringify(msg)+'\n');
    const emit=(method,data)=>reply({method,params:{threadId:'cem',turnId:'live',...data}});
    const heartbeat=()=>emit('item/started',{item:{type:'reasoning'}});
    const finish=()=>emit('turn/completed',{turn:{id:'live',status:'completed'}});
    proc.kill=()=>{proc.killed=true;};
    proc.stdin.on('data',chunk=>{
        const {method,id,params}=JSON.parse(String(chunk));
        methods.push(method);
        if(id==null)return;
        if(method==='thread/start')assert.equal(params.config.model_reasoning_effort,'low');
        if(method==='turn/start')assert.equal(params.effort,'low');
        const result=method==='account/read'?{account:{type:'chatgpt'}}:
            method==='model/list'?{data:[{model,isDefault:true}]}:
            method==='thread/start'?{thread:{id:'cem'},model,approvalPolicy:'never',sandbox:{type:'readOnly'},reasoningEffort:'low'}:
            method==='turn/start'?{turn:{id:'live'}}:{};
        if(method==='turn/start')controls=params.additionalContext;
        if(params.input)sent.push(JSON.parse(params.input[0].text));
        reply({id,result});
        if(method==='turn/start')emit('turn/started',result);
    });
    const alerts=signals();
    const client=threadClient({exe:'test',cwd,env:{CODEX_HOME:cwd},model,disabled:[],filename,tools:{specs:[]},hearing,alerts,state:()=>s,launch:()=>proc,playerContext:'Current controls',...hooks});
    t.after(async()=>{await client.close();if(fs.existsSync(filename))fs.unlinkSync(filename);fs.rmdirSync(cwd);});
    await client.start();
    const done=client.submit('planner',{});
    await flush();
    assert.deepEqual(controls,{cem_controls:{kind:'application',value:'Current controls'}});
    return {client,done,finish,s,proc,sent,methods,heartbeat,alerts,emit,sound:()=>{sounds=[{sound:'block.chest.open'}];},advance:n=>t.mock.timers.tick(n)};
}
test('bed yields a long planner turn, compacts first, then delivers waiting conversation',async t=>{
    const f=await fixture(t);
    const compact=f.client.submit('compact',{bed:true});
    const next=f.client.submit('conversation',{message:'morning'});
    await flush();assert.equal(f.methods.at(-1),'turn/interrupt');
    f.emit('turn/completed',{turn:{id:'live',status:'interrupted'}});
    assert.equal(await f.done,undefined);await flush();
    assert.equal(f.methods.at(-1),'thread/compact/start');
    f.emit('turn/started',{turn:{id:'live'}});
    f.emit('item/completed',{item:{type:'contextCompaction'}});
    f.finish();assert.equal(await compact,true);await flush();
    assert.equal(f.methods.at(-1),'turn/start');f.finish();await next;
});
test('ambient noise cannot redirect a turn, job completion arrives once without a poll',async t=>{
    const f=await fixture(t);
    f.s.current.running={id:'build'};
    f.sound();
    for(let i=0;i<5;i++){f.heartbeat();f.advance(4000);await flush();}
    assert.equal(f.sent.length,1);
    f.s.current.running=null;
    f.alerts.post({jobEnd:'build',result:'floor complete'});
    f.advance(1000);await flush();
    assert.equal(f.sent.length,2);
    const update=f.sent[1];
    assert.equal(update.event_id,f.sent[0].event_id);
    assert.equal(update.events[0].jobEnd,'build');
    assert.equal(update.sounds[0].sound,'block.chest.open');
    f.advance(2000);await flush();
    assert.equal(f.sent.length,2);
    assert.deepEqual(f.alerts.pending(),[]);
    f.finish();await f.done;
});
test('failed delivery retries and an old acknowledgement cannot clear a newer watch',()=>{
    const alerts=signals();
    alerts.post({watch:'tree',id:1});
    const first=alerts.claim();
    assert.equal(alerts.claim(),undefined);
    first.retry();assert.equal(alerts.pending()[0].id,1);
    const second=alerts.claim();
    alerts.post({watch:'tree',id:2});
    second.accept();assert.equal(alerts.pending()[0].id,2);
    alerts.removeWatch('tree');assert.deepEqual(alerts.pending(),[]);
});
test('active thought is not interrupted by behavioural timers or ambient noise',async t=>{
    const f=await fixture(t);
    f.sound();
    for(let i=0;i<16;i++){f.heartbeat();f.advance(9000);await flush();}
    assert.equal(f.proc.killed,undefined);
    assert.equal(f.sent.length,1);
    assert.deepEqual(Object.keys(f.sent[0]).sort(),['event','event_id']);
    f.finish();await f.done;
});
test('a direct voice reply is protected from idle reminders, urgent alerts can still arrive',async t=>{
    const f=await fixture(t);
    const direct=f.client.submit('conversation',{channel:'voice',speaker:'Scout',message:'How is it going?'});
    await f.done;
    for(let i=0;i<9;i++){f.heartbeat();f.advance(9000);await flush();}
    assert.equal(f.sent.filter(m=>m.idleSeconds).length,0);
    f.alerts.post({danger:'entity.creeper.primed'});
    f.advance(1000);await flush();
    assert.equal(f.sent.at(-1).events[0].danger,'entity.creeper.primed');
    assert.equal(f.sent.at(-1).event_id,f.sent[1].event_id);
    f.finish();await direct;
});
test('a genuinely silent stream still times out',async t=>{
    const f=await fixture(t);
    f.advance(119000);assert.equal(f.proc.killed,undefined);
    f.advance(1000);await assert.rejects(f.done,/silent/);assert.equal(f.proc.killed,true);
});
test('voice and chat stream in order with no attention flags, including unaddressed short speech',async t=>{
    const f=await fixture(t);
    f.s.party={companion:'Scout',outing:{minutes:8},players:[{name:'Scout'}]};
    f.s.regroup={id:'gone'};
    const inputs=[
        {speaker:'Scout',channel:'voice',message:'Okay.'},
        {speaker:'Robin',channel:'chat',message:'Wood?'},
        {speaker:'Scout',channel:'voice',message:'Thank you.'}
    ];
    const done=inputs.map(i=>f.client.submit('conversation',i));
    await flush();await flush();await flush();
    assert.equal(f.sent.length,4);
    for(const [i,{event_id,event,...data}] of f.sent.slice(1).entries()){
        assert.equal(event,'conversation');assert.ok(event_id);
        assert.deepEqual(data,inputs[i]);
    }
    f.alerts.post({watch:'lava'});
    f.advance(1000);await flush();
    assert.equal(f.sent.at(-1).event_id,f.sent[3].event_id);
    assert.equal(f.sent.at(-1).party,undefined);
    f.finish();await Promise.all([f.done,...done]);
});

test('live context reports and automatic compaction reach the active companion only',async t=>{
    const usage=[],phases=[];let automatic=0;
    const f=await fixture(t,{onUsage:u=>usage.push(u),onAutomatic:()=>automatic++,onAutomaticPhase:v=>phases.push(v)});
    const tokenUsage={last:{totalTokens:80000},modelContextWindow:100000};
    f.emit('thread/tokenUsage/updated',{threadId:'other',tokenUsage});
    f.emit('thread/tokenUsage/updated',{tokenUsage});
    f.emit('item/started',{threadId:'other',item:{type:'contextCompaction'}});
    f.emit('item/started',{turnId:'old',item:{type:'contextCompaction'}});
    await flush();assert.deepEqual(phases,[]);
    f.emit('item/started',{item:{type:'contextCompaction'}});
    await flush();assert.deepEqual(phases,[true]);
    f.emit('item/completed',{item:{type:'contextCompaction'}});
    await flush();
    assert.deepEqual(usage,[tokenUsage]);
    assert.equal(automatic,1);
    assert.deepEqual(phases,[true,false]);
    f.emit('item/started',{item:{type:'contextCompaction'}});
    f.finish();await f.done;
    assert.deepEqual(phases,[true,false,true,false]);
    assert.equal(automatic,1);
});
