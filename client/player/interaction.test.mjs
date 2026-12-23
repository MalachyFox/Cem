import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {Vec3} from '../game/node_modules/vec3/wrapper.mjs';
import {runScript,survey} from './scripts.mjs';
import {watchManager} from './watches.mjs';
import {installScreens,mapView} from './screens.mjs';
import {nextEvent} from './timing.mjs';
import {body} from './body.mjs';
import {skillBook} from './tools.mjs';
import {guide} from './guide.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function fixture(){
    const bot=new EventEmitter(),target={id:2,name:'wolf',type:'animal',width:.6,height:.85,position:new Vec3(0,64,2),metadata:[8,0,null,false]};
    const events=[];
    Object.assign(bot,{entity:{id:1,position:new Vec3(0,64,0)},entities:{2:target},health:20,food:18,output:'',
        registry:{entitiesByName:{wolf:{metadataKeys:['health','flags','owneruuid','baby','mob_flags']}}},game:{dimension:'overworld'},
        world:{raycast:()=>null},lookAt:async()=>{},attack:e=>events.push(e.id),clearControlStates(){},activateItem(){events.push('use');},deactivateItem(){events.push('release');},
        _client:new EventEmitter(),inventory:Object.assign(new EventEmitter(),{id:0,slots:[]}),quickBarSlot:3,setQuickBarSlot:i=>events.push(i)});
    return {bot,target,events};
}
test('one hit resolves IDs from a snapshot, checks visibility, ownership, reach and identity after aiming',async()=>{
    const {bot,target,events}=fixture(),hit=()=>runScript(bot,'Mal','bot.attack({id:2})');
    await hit();
    target.type='player';await assert.rejects(hit(),/non-player/);
    target.type='animal';target.metadata[1]=4;await assert.rejects(hit(),/tamed/);
    target.metadata[1]=0;target.position.z=5;await assert.rejects(hit(),/reach/);
    target.position.z=2;bot.world.raycast=()=>({intersect:new Vec3(0,65,1)});await assert.rejects(hit(),/block/i);
    bot.world.raycast=()=>null;bot.lookAt=async()=>{bot.entities[2]={...target};};await assert.rejects(hit(),/changed/);
    delete bot.entities[2];await assert.rejects(hit(),/gone/);
    assert.deepEqual(events,[2]);
});
test('read-only access permits inspections but rejects interaction and direct bridge writes',async()=>{
    const {bot}=fixture();
    assert.equal(await survey(bot,'return bot.inspect(2).health'),"8");
    for(const code of ['bot.interact(2)','call("attack",2)','screen.click(0,"left",0)','bot.glide()','bot.drive(["forward"],12)','bot.writeBook(["test"])']){
        await assert.rejects(survey(bot,code),/Read-only/);
    }
    await assert.rejects(runScript(bot,null,'bot.drive(["teleport"],2)'),/arguments/);
    await assert.rejects(runScript(bot,null,'bot.drive(["forward"],1000)'),/arguments/);
    await assert.rejects(runScript(bot,null,'screen.click(0,"left",1)'),/Screen changed/);
});
test('an interrupted bow draw cancels without firing or leaving the wrong hotbar selection',async()=>{
    const {bot,events}=fixture();bot.heldItem={name:'bow'};
    const end=runScript(bot,null,'bot.activateItem();bot.waitForTicks(50);bot.deactivateItem();');
    for(let i=0;i<50&&!events.length;i++)await sleep(20);
    bot.interrupt_code=true;await end;assert.deepEqual(events,['use',4,3]);
});
test('map keeps partial updates separate and displays only the held map',async()=>{
    const {bot}=fixture();installScreens(bot);
    bot.heldItem={name:'filled_map',componentMap:new Map([['map_id',{data:4}]])};
    const send=(id,x)=>bot._client.emit('map',{itemDamage:id,scale:0,x,y:2,columns:1,rows:1,data:Buffer.of(7)});
    send(1,1);assert.throws(()=>mapView(bot),/Waiting/);
    send(4,1);send(4,2);
    const frame=mapView(bot);assert.equal(frame.data.known,2);assert.equal(frame.png.toString('ascii',1,4),'PNG');
    assert.equal(await survey(bot,'return bot.readMap().rows[2][1]'),'7');
});
test('timed game events filter entity IDs and release listeners',async()=>{
    const {bot,target}=fixture();
    const done=nextEvent(bot,['hurt','gone'],2,5);
    bot.emit('entityHurt',bot.entity);bot.emit('entityGone',target);
    assert.equal((await done).type,'gone');assert.equal(bot.listenerCount('entityHurt'),0);
    assert.equal(await nextEvent(bot,['inventory'],0,1),null);
    assert.equal(bot.inventory.listenerCount('updateSlot'),0);
});
test('editable starter and pinned reaction survive reopen, unbinding leaves an observation',async()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cem-test-'));
    try{
        const {bot}=fixture(),book=skillBook(dir),life={},events=[],calls=[];
        const m=watchManager({bot,life,library:book,current:()=>null,wake:e=>events.push(e),save(){},onReaction:(r,e)=>calls.push(r.version)});
        m.install({name:'watcher',targets:['wolf'],radius:4,scope:'persistent',kind:'entity_near'});
        m.bind({name:'watcher',skill:'selfDefense',args_json:'{}',policy:'interrupt'});
        book.save('revised','return 2;','','selfDefense');
        m.tick();await sleep(10);
        assert.deepEqual(calls,['base.selfDefense']);
        assert.equal(skillBook(dir).read('selfDefense').code,'return 2;');
        m.bind({name:'watcher',policy:'notify'});m.tick();await sleep(10);
        assert.equal(calls.length,1);assert.ok(events.length);
        m.close();assert.ok(guide('combat').combat.includes('attack'));
    }finally{fs.unlinkSync(path.join(dir,'player-skills.json'));fs.rmdirSync(dir);}
});
test('idle-only reactions leave a busy job alone and expired reactions cannot start',async()=>{
    const motor=body({isIdle:()=>false},{read:()=>({code:'return 3'})},()=>{},()=>{});
    assert.equal(await motor.react({policy:'idle'},{},()=>true),'busy');
    assert.match(await motor.react({policy:'interrupt'},{},()=>false),/expired/);
});

test('recover an empty boat or raft only within reach, rechecking passengers after aiming',async()=>{
    const {bot,target,events}=fixture();
    const hit=()=>runScript(bot,'Player','bot.attack({id:2})');
    Object.assign(target,{name:'oak_boat',type:'other',passengers:[],height:.5625,width:1.375});
    await hit();
    target.name='bamboo_raft';await hit();
    target.passengers=[bot.entity];await assert.rejects(hit(),/empty boat/);
    target.passengers=[];target.position.z=6;await assert.rejects(hit(),/reach/);
    target.position.z=2;bot.lookAt=async()=>{target.passengers=[{id:3}];};
    await assert.rejects(hit(),/empty boat/);
    target.name='item';await assert.rejects(hit(),/living mob/);
    assert.deepEqual(events,[2,2]);
});
