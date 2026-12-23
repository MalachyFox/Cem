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
  time:{day:4,timeOfDay:15000},world:{raycast:()=>null},
  async activateBlock(block){if(block.fail)throw Error('no click');return block.sent}
 });
 const state={running:null,lines:[],compactions:0,now:100,played:true};
 const rest=memoryBreak({bot:agent,book,job:()=>state,now:()=>state.now,alerts:{post:e=>events.push(e)},hostile:isHostile,
  announce:async text=>{state.lines.push(text);return state.played},compact:async bed=>{state.bed=bed;state.compactions++;return state.finish??true}});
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
const bed={name:'light_blue_bed',position:new Vec3(2,64,1)};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('only the actual bed click starts the shroud, which outlasts vanilla sleep',async t=>{
 const {agent,book,rest,state}=example(t);
 const click=Promise.withResolvers(),finished=Promise.withResolvers(),phases=[];
 agent.on('cem:compaction',p=>phases.push({...p,calls:state.compactions}));
 state.finish=finished.promise;
 book.record(null);rest.prepare(msg);
 const looking=agent.activateBlock({...bed,sent:click.promise});
 await flush();assert.equal(state.compactions,0);assert.deepEqual(phases,[]);
 state.now=2000;click.resolve(true);await looking;
 assert.deepEqual(phases,[{active:true,at:2000,trigger:'bed',calls:1}]);
 agent.emit('sleep');agent.emit('wake');await agent.activateBlock(bed);
 await rest.afterTurn();assert.equal(phases.length,1);
 state.now=25350;finished.resolve(true);await flush();
 assert.equal(phases.length,2);
 assert.deepEqual(phases[1],{active:false,at:25350,trigger:'bed',calls:1});
});
test('cancelled, failed and closed breaks release the viewer, even if an automatic break overlaps',async t=>{
 const {agent,rest,state}=example(t);
 const edges=[];agent.on('cem:compaction',p=>edges.push(p.active));
 for(const error of [false,true]){
  const finish=Promise.withResolvers();state.finish=finish.promise;
  await agent.activateBlock(bed);
  if(error)finish.reject(Error('test failure'));else finish.resolve(false);
  await flush();
 }
 assert.deepEqual(edges,[true,false,true,false]);
 rest.automaticPhase(true);rest.automaticPhase(true);
 const finish=Promise.withResolvers();state.finish=finish.promise;
 await agent.activateBlock(bed);rest.automaticPhase(false);
 assert.deepEqual(edges,[true,false,true,false,true]);
 rest.close();finish.resolve(true);await flush();
 assert.deepEqual(edges,[true,false,true,false,true,false]);
});
test('a daytime click starts compaction immediately, even in danger, during a running script',async t=>{
 const {agent,events,rest,state,read}=example(t,3);
 agent.time.timeOfDay=4000;agent.entity.onGround=false;
 agent.entities.z={type:'hostile',position:new Vec3(3,64,0),metadata:[]};
 agent.emit('entityHurt',agent.entity);
 state.running={id:'script'};state.goal='Find the stronghold';state.played=false;
 const finish=Promise.withResolvers();state.finish=finish.promise;
 await agent.activateBlock(bed);
 assert.equal(state.compactions,1);assert.equal(state.bed,true);assert.equal(read().pendingBreak,'bed');
 assert.equal(read().decisions,3);assert.deepEqual(state.lines,[]);
 await agent.activateBlock(bed);agent.emit('sleep');agent.emit('wake');await rest.afterTurn();
 assert.equal(state.compactions,1);
 finish.resolve(true);await flush();
 assert.equal(read().lastCompaction.trigger,'bed');assert.equal(read().decisions,0);
 assert.equal(read().entries.old.fact,'Built the terrace.');
 assert.match(read().entries.resume_point.fact,/2, 64, 1.*Find the stronghold/);
 assert.equal(events.at(-1).resume,read().entries.resume_point.fact);
});
test('a night click supersedes a pending manual break without a repeat on wake',async t=>{
 const {agent,book,rest,state,read}=example(t);
 book.record(null);rest.prepare(msg);
 await agent.activateBlock({...bed,name:'red_bed'});agent.emit('sleep');
 await flush();agent.emit('wake');await rest.afterTurn();
 assert.equal(state.compactions,1);assert.equal(read().lastCompaction.trigger,'bed');
 assert.deepEqual(rest.context(),{});
});
test('non-beds, explosive dimensions, failed activations and closed minds never trigger compaction',async t=>{
 const {agent,rest,state}=example(t);
 const edges=[];agent.on('cem:compaction',p=>edges.push(p));
 for(const dimension of ['the_end','the_nether']){agent.game.dimension=dimension;await agent.activateBlock(bed);}
 agent.game.dimension='overworld';
 for(const name of ['bedrock','chest','red_bed_item'])await agent.activateBlock({...bed,name});
 await assert.rejects(agent.activateBlock({...bed,fail:true}),/no click/);
 assert.equal(await agent.activateBlock({...bed,sent:false}),false);
 rest.close();await agent.activateBlock(bed);assert.equal(state.compactions,0);
 assert.deepEqual(edges,[]);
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
