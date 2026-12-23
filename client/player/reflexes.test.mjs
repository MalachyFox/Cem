import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setImmediate as flush,setTimeout as delay} from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Vec3} from '../game/node_modules/vec3/wrapper.mjs';
import {watchManager} from './watches.mjs';
import {skillBook} from './tools.mjs';
import {body} from './body.mjs';
import {collectDrops} from './drops.mjs';
import {runScript} from './scripts.mjs';
import {starterReactions} from './reflexes.mjs';
import {guide} from './guide.mjs';

const guard={name:'guard',event:'attacked',handler:'counter',policy:'interrupt',radius:8};
const gather={name:'drops',event:'itemsNearby',handler:'gatherDrops',policy:'idle',radius:12};
function fixture(t){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cem-events-'));
    const library=skillBook(dir),life={},hits=[],alerts=[],items=[];
    const here=new Vec3(0,64,0);
    const mob={name:'drowned',type:'hostile',id:12,isValid:true,position:here.offset(2,0,0),height:1.9,width:.6,metadata:[10,0]};
    const bot=Object.assign(new EventEmitter(),{
        health:20,food:19,oxygenLevel:20,game:{dimension:'overworld'},time:{day:3},entity:{id:1,position:here},entities:{12:mob},
        registry:{entitiesByName:{drowned:{metadataKeys:['health','mob_flags']}}},blockAt:()=>({name:'air'}),
        _client:new EventEmitter(),inventory:Object.assign(new EventEmitter(),{id:0,slots:[],items:()=>items}),
        world:{raycast:()=>null},output:'',async lookAt(){},clearControlStates(){},attack(e){hits.push(e.id);e.metadata[0]=0;}
    });
    const drop=(id,x)=>bot.entities[id]={id,name:'item',position:here.offset(x,0,0),getDroppedItem:()=>({name:'apple',count:2})};
    let now=0;
    const open=onReaction=>watchManager({bot,life,library,current:()=>null,save(){},wake:e=>alerts.push(e),onReaction,now:()=>now});
    t.after(()=>{const file=path.join(dir,'player-skills.json');if(fs.existsSync(file))fs.unlinkSync(file);fs.rmdirSync(dir);});
    return {bot,mob,life,library,hits,items,drop,open,alerts,advance:n=>{now+=n;}};
}
test('starter subscriptions are editable and removing one survives a reconnect',t=>{
    const {life,library,open}=fixture(t);
    life.watches=starterReactions(library);
    const m=open();
    assert.deepEqual(m.list().map(w=>[w.event,w.reaction.skill,w.reaction.policy]),[
        ['attacked','counter','interrupt'],['itemsNearby','gatherDrops','idle']
    ]);
    m.remove('gatherDrops');
    m.close();
    const resumed=open();
    t.after(()=>resumed.close());
    assert.deepEqual(resumed.list().map(w=>w.name),['counter']);
});
test('the on-demand script reference fits in one tool result',()=>{
    assert.ok(guide().topics.includes('scripts'));
    const data=guide('scripts');
    assert.match(data.reference,/collectDrops/);
    assert.ok(JSON.stringify(data).length<=14000);
});
test('an actual attack interrupts a gathering job and runs a single QuickJS counter without a model turn',async t=>{
    const {bot,mob,open,hits,library}=fixture(t);
    let busy=false,interrupted=0,done;
    const actions={cancelResume(){},get currentActionLabel(){return busy?'action:newAction':null;},
        async runAction(label,fn){
            assert.equal(busy,false);busy=true;bot.interrupt_code=false;
            try{await fn();return {success:true,message:bot.output};}finally{busy=false;}
        },
        async stop(){bot.interrupt_code=true;while(busy)await delay(10);}
    };
    const motor=body({bot,actions,isIdle:()=>!busy},library,()=>{},(job,result)=>{done=result;});
    const m=open((binding,event,valid)=>motor.react(binding,event,valid,'Cem',()=>interrupted++));
    t.after(()=>m.close());m.subscribe(guard);
    await motor.react({policy:'idle',skill:'waiting',version:library.save('wait','await bot.waitForTicks(100);','','waiting')},{watch:'drops'},()=>true);
    bot.emit('entityHurt',bot.entity);bot.emit('entityHurt',mob,bot.entity);await flush();assert.equal(interrupted,0);
    bot.emit('entityHurt',bot.entity,mob);
    for(let n=0;n<100&&!hits.length;n++)await delay(25);
    assert.deepEqual(hits,[12]);assert.equal(interrupted,1);
    for(let n=0;n<100&&!done;n++)await delay(25);
    assert.equal(done?.failed,false);assert.equal(motor.get(),null);
});
test('edits follow the named skill, subscriptions survive reload, stale attackers cannot be targeted',async t=>{
    const {open,library,life,bot,mob}=fixture(t);
    const calls=[],record=async(b,e)=>{calls.push([b.version,e.attacker.id]);return {id:'job'};};
    const one=open(record);
    one.subscribe({...guard,handler:'return args.event.attacker.id;'});
    const id=library.save('new revision','return 12;','','on.guard');
    one.close();assert.equal(bot.listenerCount('entityHurt'),0);
    const m=open(record);t.after(()=>m.close());
    assert.throws(()=>m.subscribe({...guard,handler:'missingSkill'}));
    life.paused=true;bot.emit('entityHurt',bot.entity,mob);life.paused=false;
    bot.emit('entityHurt',bot.entity,mob);bot.emit('death');await flush();assert.deepEqual(calls,[]);
    bot.emit('entityHurt',bot.entity,mob);await flush();assert.deepEqual(calls,[[id,12]]);
    m.remove('guard');bot.emit('entityHurt',bot.entity,mob);await flush();assert.equal(calls.length,1);
});
test('drops wait for an idle body, coalesce, rearm, and leave a factual record across a memory break',async t=>{
    const {open,bot,drop,advance,mob}=fixture(t);
    let attempts=0;
    const m=open(async(b,e)=>{assert.equal(e.items[0].stack.name,'apple');return ++attempts===1?'busy':{id:'x'};});
    t.after(()=>m.close());m.subscribe(gather);drop(20,9);drop(21,2);
    bot.emit('cem:compaction',{active:true});m.tick();await flush();assert.equal(attempts,0);
    bot.emit('cem:compaction',{active:false});
    const tick=async()=>{advance(500);m.tick();await flush();};
    await tick();await tick();await tick();assert.equal(attempts,2);
    bot.emit('playerCollect',bot.entity,bot.entities[21]);delete bot.entities[21];await tick();
    drop(22,6);await tick();assert.equal(attempts,3);
    bot.emit('entityHurt',bot.entity,mob);bot.emit('death');bot.time.day++;
    m.finished({label:'raft',reaction:'drops'},{failed:true,result:'blocked'});
    const review=m.review();assert.equal(review.deaths,1);assert.equal(review.pickups,1);assert.equal(review.lastAttacker,'drowned');
    assert.equal(review.fromDay,3);assert.equal(review.toDay,4);assert.equal(review.failures,1);
    assert.equal(m.review().deaths,0);
});
test('a sweep goes past blocked items and counts only real pickups, including an item beyond eight blocks',async t=>{
    const {bot,items,drop}=fixture(t);
    const pf={Movements:class{},goals:{GoalFollow:class{constructor(e){this.x=e.position.x;}},GoalBlock:class{constructor(x){this.x=x;}}}};
    const prev={},visited=[];
    bot.pathfinder={movements:prev,setMovements(m){this.movements=m;},async goto(g){
        visited.push(g.x);if(g.x===2)throw Object.assign(Error('blocked'),{name:'NoPath'});
        if(g.x===4){delete bot.entities[4];return;}
        items.push({name:'apple',count:2});bot.emit('playerCollect',bot.entity,bot.entities[9]);delete bot.entities[9];
    }};
    drop(2,2);drop(4,4);drop(9,9);drop(15,15);
    const report=await collectDrops(bot,12,pf);
    assert.deepEqual(visited,[2,2,4,9]);assert.deepEqual(report.gained,{apple:2});assert.equal(report.remaining,1);
    assert.equal(bot.pathfinder.movements,prev);assert.equal(bot.listenerCount('playerCollect'),0);
    assert.equal((await collectDrops(bot,12,pf)).pickedUp,false);
    await assert.rejects(runScript(bot,null,'await skills.collectDrops(bot,25);'),/1\.\.24/);
});
