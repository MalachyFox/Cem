import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {installScreens,screenCall} from './screens.mjs';
import {speakingLook} from './speaking-look.mjs';
const {Vec3}=createRequire(new URL('../game/package.json',import.meta.url))('vec3');
import test from 'node:test';
test('sign editor handles proxies and both sides, speech gaze yields to jobs and hurt',async()=>{
const me=Object.assign(new EventEmitter(),{_client:new EventEmitter(),entity:{position:new Vec3(0,64,0),yaw:0,pitch:0},health:20,inventory:{slots:[]},players:{Cem2:{entity:{position:new Vec3(5,65,0)}}},getControlState:()=>false});
const proxy=new Proxy(me,{}),pos=new Vec3(1,64,0);
const lines=['Field','3 rows','1 seed','Day One'],faces=['',''];
me.blockAt=()=>({position:pos,observation:'visible',name:'birch_sign',getSignText:()=>faces});
me.updateSign=(_,v,back)=>{faces[+back]=v};
installScreens(me);installScreens(proxy);
assert.equal(me._client.listenerCount('open_sign_entity'),1);
const open=front=>me._client.emit('open_sign_entity',{isFrontText:front,location:pos});
open(true);
assert.equal((await screenCall(proxy,'screen',[])).signEditor.side,'front');
await assert.rejects(screenCall(proxy,'writeSign',[lines,true]),/front is open/);
assert.equal((await screenCall(proxy,'writeSign',[lines])).confirmed,true);
assert.equal(faces[0],lines.join('\n'));
setTimeout(()=>open(false),45);
assert.equal((await screenCall(proxy,'writeSign',[['back']])).side,'back');
assert.equal(faces[1],'back\n\n\n');
console.log('PASS real/view identity, front and back, delayed editor, side mismatch and readback');
let now=1000,busy=true,calls=0;
me.look=async(yaw,pitch)=>{++calls;Object.assign(me.entity,{yaw,pitch})};
const gaze=speakingLook(me,'Cem2',()=>busy,()=>now);
gaze.message({speakingTo:'Cem2',until:4000});
gaze.tick();assert.equal(calls,0);busy=false;
for(let i=0;i<20;i++){now+=50;me.emit('physicsTick')}
assert(Math.abs(me.entity.yaw+Math.PI/2)<.03);assert(me.entity.pitch>0);
me.entity.yaw=0;me.emit('entityHurt',me.entity);gaze.tick();assert.equal(me.entity.yaw,0);
now=4200;gaze.tick();assert.equal(me.entity.yaw,0);gaze.close();
assert.equal(me.listenerCount('physicsTick'),0);
console.log('PASS speaking turn to eyes, busy and hurt priority, time limit and teardown');

});
