import {setTimeout as sleep} from 'node:timers/promises';
import {physical} from './perception.mjs';
import conv from '../game/node_modules/mineflayer/lib/conversions.js';
import {Vec3} from '../game/node_modules/vec3/wrapper.mjs';

const rides=new WeakMap();
export const isBoat=e=>/(?:^|_)(?:boat|raft)$/.test(e.name);
function detach(bot,v){
    if(bot.vehicle!==v)return;
    bot.vehicle=null;bot.entity.vehicle=null;
    bot.emit('dismount',v);
}
export function installRiding(bot){
    if(rides.has(bot))return rides.get(bot);
    const state={correction:0};
    rides.set(bot,state);
    // Mineflayer adds passengers but misses a removal on an empty seat update.
    bot._client.on('set_passengers',({entityId,passengers})=>{
        const v=bot.entities[entityId];if(!v)return;
        for(const p of v.passengers||[])if(!passengers.includes(p.id)&&p.vehicle===v)p.vehicle=null;
        v.passengers=passengers.map(id=>bot.entities[id]).filter(Boolean);
        if(!passengers.includes(bot.entity.id))detach(bot,v);
    });
    bot.on('entityMoved',e=>{if(e===bot.vehicle)seat(bot,e);});
    bot.on('entityGone',e=>detach(bot,e));
    bot._client.on('vehicle_move',p=>{
        const v=bot.vehicle;if(!v)return;
        state.correction++;
        v.position.set(p.x,p.y,p.z);v.yaw=conv.fromNotchianYaw(p.yaw);
        v.pitch=conv.fromNotchianPitch(p.pitch);
        seat(bot,v);
    });
    return state;
}
function seat(bot,v,p=v.position){
    if(bot.vehicle!==v)return;
    bot.entity.position.set(p.x,p.y+(isBoat(v)?.35:v.name==='minecart'?.1:v.height),p.z);
}
const input=(bot,inputs)=>bot._client.write('player_input',{inputs});
export async function dismount(bot){
    if(!bot.vehicle)return true;
    installRiding(bot);input(bot,{shift:true});
    try{
        for(let i=0;i<24&&bot.vehicle&&!bot.interrupt_code;i++)await sleep(50);
        if(bot.vehicle)throw Error('Still mounted. Check space to dismount.');
        await sleep(80);
        return true;
    }finally{input(bot,{});}
}
// Conservative collision check on loaded block shapes, including partial blocks.
function blocked(bot,v,p){
    const r=v.width/2-.001,lo=[p.x-r,p.y+.001,p.z-r],hi=[p.x+r,p.y+v.height-.001,p.z+r];
    for(let x=Math.floor(lo[0]);x<=hi[0];x++)
    for(let y=Math.floor(lo[1]);y<=hi[1];y++)
    for(let z=Math.floor(lo[2]);z<=hi[2];z++){
        const b=bot.blockAt(new Vec3(x,y,z),false);
        if(!b||b.shapes.some(([a,c,d,h,i,j])=>x+a<hi[0]&&y+c<hi[1]&&z+d<hi[2]&&x+h>lo[0]&&y+i>lo[1]&&z+j>lo[2]))return true;
    }
    return false;
}
function water(world,p){
    const block=world.blockAt(p.offset(0,-.02,0),false);
    return !!block&&['water','bubble_column','kelp','kelp_plant','seagrass','tall_seagrass'].includes(block.name);
}
export async function drive(bot,keys,ticks=10){
    const state=installRiding(bot),v=bot.vehicle,correction=state.correction;
    if(!v||v.passengers?.[0]!==bot.entity)throw Error('Get into the driving seat first.');
    const boat=isBoat(v),air=v.name==='happy_ghast';
    const ground=['horse','donkey','mule','skeleton_horse','zombie_horse','camel','pig','strider'].includes(v.name);
    const rails=v.name==='minecart';
    if(!boat&&!air&&!ground&&!rails)throw Error('No driver for this mount.');
    if(ground&&!v.equipment?.some(i=>i?.name==='saddle'))throw Error('Equip a saddle first.');
    if(v.name==='pig'&&bot.heldItem?.name!=='carrot_on_a_stick')throw Error('Hold a carrot on a stick.');
    if(v.name==='strider'&&bot.heldItem?.name!=='warped_fungus_on_a_stick')throw Error('Hold warped fungus on a stick.');
    const down=k=>keys.includes(k);
    const f=+down('forward')-down('back'),turn=+down('left')-down('right'),rise=+down('up')-down('down');
    if(!air&&rise)throw Error('Only happy ghasts support ascent and descent.');
    if(air&&!v.equipment?.some(i=>i?.name?.endsWith('_harness')))throw Error('Check the harness first.');
    // Only the movement solver checks the actual loaded hull volume. A
    // script sees the normal visibility-limited world, even while mounted.
    const collisionWorld=physical(bot);
    const initial=v.position.clone();
    // Server broadcasts are relative to the previous server sample.
    // Never feed those deltas back into the ongoing input simulation.
    let position=initial,yaw=v.yaw,speed=0,angular=0,applied=0,reason;
    const paddles=(leftPaddle,rightPaddle)=>bot._client.write('steer_boat',{leftPaddle,rightPaddle});
    try{
        input(bot,{forward:f>0,backward:f<0,left:turn>0,right:turn<0,jump:rise>0});
        if(boat)paddles(f!==0||turn<0,f!==0||turn>0);
        for(;applied<ticks;applied++){
            if(bot.interrupt_code||bot.vehicle!==v||v.passengers?.[0]!==bot.entity||v.isValid===false||!bot.health){reason='interrupted';break;}
            if(state.correction!==correction){reason='server correction';break;}
            if(rails){
                // Rails and powered track motion are simulated by the server.
                await sleep(50);continue;
            }
            // Client-steered vehicles need a bounded movement sample per tick.
            // Scripts only supply button states and time, never a position.
            angular=boat?angular*.9+turn*Math.PI/180:turn*.055;
            yaw+=angular;
            speed=boat?speed*.9+(f>0?.04:f<0?-.005:turn?.005:0):speed*.85+f*.015;
            if(ground)speed=Math.max(-.08,Math.min(.16,speed*1.1));
            const next=position.offset(-Math.sin(yaw)*speed,air?rise*.09:0,-Math.cos(yaw)*speed);
            if(boat&&(!water(collisionWorld,position)||!water(collisionWorld,next))){reason='shore or no water';break;}
            if(ground){
                const support=collisionWorld.blockAt(next.offset(0,-.05,0),false);
                const supported=support?.shapes.some(shape=>Math.abs(support.position.y+shape[4]-next.y)<.08);
                if(!supported&&!(v.name==='strider'&&support?.name==='lava')){reason='edge or change in terrain';break;}
            }
            if(blocked(collisionWorld,v,next)){reason='obstacle';break;}
            position=next;
            const rotation={yaw:conv.toNotchianYaw(yaw),pitch:air?-rise*45:0};
            bot.entity.yaw=yaw;bot.entity.pitch=conv.fromNotchianPitch(rotation.pitch);
            bot._client.write('look',{...rotation,flags:{onGround:ground}});
            bot._client.write('vehicle_move',{x:next.x,y:next.y,z:next.z,...rotation,onGround:ground});
            seat(bot,v,next);await sleep(50);
        }
    }finally{
        if(boat)paddles(false,false);
        input(bot,{});
    }
    await sleep(150);
    if(state.correction!==correction)reason='server correction';
    return {applied,reason,from:initial,position:v.position,yaw:v.yaw};
}
