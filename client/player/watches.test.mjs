import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {Vec3} from '../game/node_modules/vec3/wrapper.mjs';
import WorldSync from '../game/node_modules/prismarine-world/src/worldsync.js';
import {sense,getTarget} from './sight.mjs';
import {watchManager} from './watches.mjs';
import {EventEmitter} from 'node:events';

function fixture(){
    const blocks=new Map();
    const block=(z,name,x=0)=>{blocks.set([x,65,z].join(),{name,position:new Vec3(x,65,z),shapes:[[0,0,0,1,1,1]]});};
    const bot={health:20,food:19,game:{dimension:'overworld'},entities:{},
        entity:{position:new Vec3(.5,64,.5),eyeHeight:1.62,yaw:0,pitch:0},
        world:{raycast:WorldSync.prototype.raycast,getBlock:p=>blocks.get([p.x,p.y,p.z].join())},
        findBlocks:o=>[...blocks.values()].filter(b=>o.matching.includes(bot.registry.blocksByName[b.name].id)).map(b=>b.position),
        registry:{blocksByName:{diamond_ore:{id:1,name:'diamond_ore'},deepslate_diamond_ore:{id:2,name:'deepslate_diamond_ore'},stone:{id:3,name:'stone'}},entitiesByName:{creeper:{id:4}}}};
    Object.setPrototypeOf(bot,EventEmitter.prototype);
    const life={},events=[],library={read:()=>({id:'A',code:'return bot.food < args.below ? bot.food : null;'})};
    let time=0,project=null;
    const open=()=>watchManager({life,bot,library,save(){},current:()=>project,wake:e=>events.push(e),now:()=>time});
    const m=open();
    return {block,bot,events,life,open,m,tick:(n=200)=>{time+=n;m.tick();},setProject:g=>project=g};
}
const ore={name:'diamonds',kind:'visible_block',targets:['diamond_ore','deepslate_diamond_ore'],radius:14,scope:'persistent'};
const mob={name:'danger',kind:'entity_near',targets:['creeper'],radius:10,scope:'persistent'};
test('a stationary all-around scan survives head turns and refreshes after a block update or step',()=>{
    const {m,block,bot,tick,events}=fixture();
    let scans=0;
    const find=bot.findBlocks;bot.findBlocks=opts=>{scans++;return find(opts);};
    m.install(ore);tick();const first=scans;
    tick(700);tick(700);assert.equal(scans,first);
    block(-4,'diamond_ore');bot.emit('blockUpdate');tick(700);
    assert.equal(scans,first+1);assert.equal(events.length,1);
    bot.entity.yaw=Math.PI;tick(700);assert.equal(scans,first+1);
    bot.entity.position.x+=.25;tick(700);assert.equal(scans,first+2);
    m.close();assert.equal(bot.listenerCount('blockUpdate'),0);
});
test('sweeps include exposed blocks behind and beside Cem while the crosshair remains directional',()=>{
    const {block,bot}=fixture();
    block(-4,'diamond_ore');block(-3,'stone');block(4,'deepslate_diamond_ore');
    assert.equal(getTarget(bot).name,'stone');
    assert.deepEqual(sense(bot,ore).map(b=>b.position.z),[4]);
    block(-4,'deepslate_diamond_ore',3);
    assert.deepEqual(sense(bot,ore).map(b=>[b.position.x,b.position.z]),[[0,4],[3,-4]]);
    assert.deepEqual(sense(bot,{...ore,kind:'crosshair'}),[]);
    bot.entity.yaw=Math.PI;
    assert.equal(getTarget(bot).name,'deepslate_diamond_ore');
    assert.equal(sense(bot,{...ore,kind:'crosshair'})[0].position.z,4);
});
test('simultaneous watches deduplicate while moving, rearm after leaving and stop by name',()=>{
    const {m,block,bot,tick,events}=fixture();
    m.install(ore);m.install(mob);
    const c=bot.entities[7]={id:7,name:'creeper',position:new Vec3(0,64,9)};
    block(-4,'diamond_ore');tick();
    assert.equal(events.length,2);
    for(let i=0;i<40;i++){c.position.z-=.08;tick(250);}
    assert.equal(events.length,2);
    c.position.z=18;tick(300);c.position.z=6;tick(200);
    assert.equal(events.length,2);
    c.position.z=18;tick(2400);c.position.z=8;tick();
    assert.equal(events.length,3);
    m.remove('danger');assert.deepEqual(m.list().map(w=>w.name),['diamonds']);m.close();
});
test('a one-off expires, project changes drop project watches, persistent watches reload, pause suspends detection',()=>{
    const {m,bot,open,setProject,life,events,tick}=fixture();
    setProject({});m.install({...ore,scope:'project'});m.install({...mob,scope:'once'});
    bot.entities[9]={name:'creeper',id:9,position:new Vec3(3,64,1)};
    life.paused=true;tick();assert.equal(events.length,0);
    life.paused=false;tick();assert.equal(events.length,1);assert.equal(m.list().length,1);
    setProject(null);tick();assert.equal(m.list().length,0);
    m.install(mob);m.close();const next=open();
    assert.equal(next.list()[0].name,'danger');next.close();
});
test('custom saved condition stays read-only and wakes on a false to true transition',async()=>{
    const {m,tick,events,bot}=fixture();
    m.install({kind:'skill',name:'snack',scope:'persistent',skill:'snack',args_json:'{"below":10}'});
    tick(4010);await sleep(300);assert.equal(events.length,0);
    bot.food=9;tick(4010);
    for(let i=0;i<35&&!events.length;i++)await sleep(40);
    assert.equal(events[0]?.matches[0].value,'9');
    tick(4010);await sleep(300);assert.equal(events.length,1);m.close();
});
