import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {memoryBreak} from './rest.mjs';
import {EventEmitter} from 'node:events';
import os from 'node:os';
const mind=path.resolve(import.meta.dirname,'../game');
import {journal} from '../game/src/models/journal.js';
const {Vec3}=createRequire(path.join(mind,'package.json'))('vec3');
const {isHostile}=await import(pathToFileURL(path.join(mind,'src/agent/library/mobs.js')));
const msg={announcement:'I need to compact for a moment. These four walls will do.',note:'At the stone hut. Resume the wheat path.'};
function example(t,initial=59){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'testworld-'));
 const file=path.join(dir,'journal.json');
 fs.writeFileSync(file,JSON.stringify({entries:{old:{fact:'Built the terrace.',updated:1}},decisions:initial}));
 const book=journal(dir),events=[],agent=Object.assign(new EventEmitter(),{
  entity:{onGround:true,position:new Vec3(0,64,0)},entities:{},health:20,game:{dimension:'overworld'},
  time:{day:4,timeOfDay:15000},world:{raycast:()=>null}
 });
 const state={running:null,lines:[],compactions:0,now:100,played:true};
 const rest=memoryBreak({bot:agent,book,job:()=>state,now:()=>state.now,alerts:{post:e=>events.push(e)},hostile:isHostile,
  announce:async text=>{state.lines.push(text);return state.played},compact:async()=>{state.compactions++;return true}});
 book.attach(agent,rest.request);
 t.after(()=>rest.close());
 return {dir,book,agent,events,state,rest,read:()=>JSON.parse(fs.readFileSync(file))};
}
test('a pending context warning survives a save and resume',async t=>{
 const {dir,book,rest,read}=example(t,2);
 book.usage({last:{totalTokens:232093},modelContextWindow:258400});
 rest.close();await Promise.resolve();
 assert.equal(read().pendingBreak,'context');
 const again=journal(dir),received=[];
 again.attach(new EventEmitter(),async reason=>{received.push(reason);return true});
 await Promise.resolve();assert.deepEqual(received,['context']);assert.equal(read().pendingBreak,undefined);
});
test('a long first turn gets one early warning from real context use',async t=>{
 const {book,events,rest,state,read}=example(t,0);
 const update=(totalTokens,modelContextWindow=258400)=>book.usage({last:{totalTokens},total:{totalTokens:5000000},modelContextWindow});
 update(193799);update(227425,null);update(227425,0);assert.equal(events.length,0);
 update(193800);update(227425);assert.equal(events.length,1);assert.equal(state.compactions,0);
 rest.prepare(msg);await rest.afterTurn();assert.equal(state.compactions,1);
 assert.equal(read().lastCompaction.trigger,'context');assert.deepEqual(rest.context(),{});
});
test('a forced compaction supersedes the planned break',async t=>{
 const {book,rest,state,read}=example(t);
 book.record(null);rest.prepare(msg);rest.automatic();await rest.afterTurn();
 assert.equal(state.compactions,0);assert.equal(read().decisions,0);assert.deepEqual(rest.context(),{});
});
test('night skipped in bed schedules only after a morning wake',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const {agent,events,rest,state,read}=example(t,3);
 agent.emit('sleep');agent.emit('wake');t.mock.timers.tick(1900);
 assert.equal(events.length,0);
 agent.emit('sleep');agent.time={day:5,timeOfDay:4};agent.emit('wake');
 t.mock.timers.tick(1799);assert.equal(events.length,0);t.mock.timers.tick(1);
 assert.match(events[0].memoryBreak,/shelter/);assert.equal(state.compactions,0);
 rest.prepare(msg);assert.deepEqual(state.lines,[msg.announcement]);
 assert.equal(state.compactions,0);
 await rest.afterTurn();assert.equal(state.compactions,1);assert.equal(read().lastCompaction.trigger,'bed');
 assert.equal(read().entries.old.fact,'Built the terrace.');assert.equal(read().entries.resume_point.fact,msg.note);
 assert.equal(events.at(-1).resume,msg.note);assert.equal(read().decisions,0);
});
test('no sleep: turn 60 requests a break and waits for safe, idle confirmation',async t=>{
 const {agent,book,events,state,rest,read}=example(t);
 assert.throws(()=>rest.prepare(msg),/No scheduled/);
 book.record(null);assert.match(events[0].memoryBreak,/due/);
 state.running={id:'route'};assert.throws(()=>rest.prepare(msg),/Finish/);state.running=null;
 agent.entity.isInWater=true;assert.throws(()=>rest.prepare(msg),/dry/);agent.entity.isInWater=false;
 agent.entities.z={name:'zombie',type:'hostile',position:new Vec3(3,64,0),metadata:[]};
 assert.throws(()=>rest.prepare(msg),/hostile/);assert.equal(state.lines.length,0);
 agent.world.raycast=()=>({name:'wall'});
 rest.prepare(msg);agent.emit('entityHurt',agent.entity);await rest.afterTurn();
 assert.equal(state.compactions,0);assert.match(events.at(-1).memoryBreak,/hurt/);
 state.now+=9000;rest.prepare(msg);await rest.afterTurn();
 assert.equal(state.compactions,1);assert.equal(read().lastCompaction.trigger,'fallback');
 assert.equal(read().decisions,0);
});
test('failed narration and an interrupted job keep the memory intact',async t=>{
 const {book,rest,state,read}=example(t);
 book.record(null);state.played=false;rest.prepare(msg);await rest.afterTurn();
 assert.equal(state.compactions,0);
 state.played=true;rest.prepare(msg);rest.cancel();await rest.afterTurn();
 assert.equal(state.compactions,0);rest.close();await Promise.resolve();assert.equal(read().decisions,60);
});
