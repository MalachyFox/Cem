import {Vec3} from '../game/node_modules/vec3/wrapper.mjs';
import pf from '../game/node_modules/mineflayer-pathfinder/index.js';
import {isHostile} from '../game/src/agent/library/mobs.js';
import {installRiding,drive,dismount,isBoat} from './riding.mjs';

export const interactionOps={
    inspect:'i',held:'',offhand:'',vehicle:'',approach:'id',wear:'sh',unequip:'h',
    attack:'i',interact:'i',mount:'i',dismount:'',drive:'kn',activateBlock:'xxxs',place:'xxxssb',dig:'xxx'
};
export const interactionReads=['inspect','held','offhand','vehicle'];
const item=i=>i?{name:i.name,slot:i.slot,count:i.count,durabilityUsed:i.durabilityUsed}:null;
const keys=(bot,e)=>bot.registry.entitiesByName[e.name]?.metadataKeys??[];
const value=(bot,e,k)=>e.metadata?.[keys(bot,e).indexOf(k)];
const live=e=>e?.isValid!==false&&!!e?.position;
const isMob=(bot,e)=>keys(bot,e).includes('mob_flags');
const isPlayer=e=>e.type==='player'||!!e.username;
const hands=['hand','off-hand','head','torso','legs','feet'];
const faces={up:[0,1,0],down:[0,-1,0],north:[0,0,-1],south:[0,0,1],west:[-1,0,0],east:[1,0,0]};

export function inspect(bot,e,detail=true){
    if(!live(e))return null;
    const get=k=>value(bot,e,k),mob=isMob(bot,e),flags=get('flags'),wool=get('wool');
    const out={id:e.id,name:e.name,username:e.username,position:e.position,type:e.type,
        distance:Math.round(bot.entity.position.distanceTo(e.position)*100)/100};
    if(e.name==='item')out.stack=item(e.getDroppedItem?.());
    if(mob){
        out.health=get('health');
        if(keys(bot,e).includes('baby'))out.baby=!!get('baby');
        if(isHostile(e))out.hostile=true;
        if(keys(bot,e).includes('owneruuid')){
            out.tamed=!!(get('owneruuid')||(flags&4));out.sitting=!!(flags&1);
        }
        if(['horse','skeleton_horse','zombie_horse','donkey','mule','camel','llama','trader_llama'].includes(e.name))out.tamed=!!(flags&2);
        if(Number.isInteger(wool)){out.sheared=!!(wool&16);out.color=wool&15;}
    }
    if(!detail)return out;
    return {...out,width:e.width,height:e.height,velocity:e.velocity,yaw:e.yaw,pitch:e.pitch,
        equipment:e.equipment?.filter(Boolean).map(i=>i.name),
        passengers:e.passengers?.map(p=>p.id),vehicle:e.vehicle?.id,
        heldItem:e.heldItem?.name,onGround:e.onGround};
}

function resolve(bot,id){
    const e=bot.entities[id];
    if(!live(e)||e===bot.entity||e.id!==id)throw Error('Entity gone or unloaded. Inspect again.');
    if(isMob(bot,e)&&value(bot,e,'health')===0)throw Error('Mob is no longer alive.');
    return e;
}
function same(bot,e){
    if(bot.interrupt_code||resolve(bot,e.id)!==e)throw Error('Interrupted or target changed.');
}
const eye=bot=>bot.entity.position.offset(0,bot.entity.eyeHeight??1.62,0);
function clear(bot,origin,point){
    const delta=point.minus(origin),distance=delta.norm();
    if(distance<1e-6)return true;
    const wall=bot.world.raycast(origin,delta.scaled(1/distance),distance);
    return !wall?.intersect||origin.distanceTo(wall.intersect)>=distance-1e-5;
}
function aim(bot,e,attack){
    if(isPlayer(e))throw Error('Choose a non-player entity.');
    if(attack&&isBoat(e)){
        if(bot.vehicle===e||e.passengers?.length)throw Error('Dismount and wait for an empty boat before recovering it.');
    }else if(attack){
        if(!isMob(bot,e))throw Error('Choose a living mob or empty boat.');
        if(inspect(bot,e,false).tamed)throw Error('This mob is tamed.');
    }
    const origin=eye(bot),p=e.position,half=e.width/2,h=e.height;
    if(!(half>0&&h>0))throw Error('No interactable hitbox.');
    const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
    const near=new Vec3(clamp(origin.x,p.x-half,p.x+half),clamp(origin.y,p.y,p.y+h),clamp(origin.z,p.z-half,p.z+half));
    if(origin.distanceTo(near)>3)throw Error('Entity outside reach. Approach it first.');
    for(const point of [p.offset(0,h*.64,0),near]){
        if(clear(bot,origin,point))return point;
    }
    throw Error('A block is in the way.');
}
async function approach(bot,e,r=2){
    if(bot.vehicle)throw Error('Dismount before walking.');
    if(r<1||r>16)throw Error('Approach radius is 1 to 16.');
    const distance=()=>e.position.distanceTo(bot.entity.position);
    if(distance()<=r)return inspect(bot,e);
    if(e.width>3&&distance()<=3+e.width/2&&r>=2){
        try{aim(bot,e,false);return inspect(bot,e);}catch{}
    }
    const finder=bot.pathfinder,previous=finder.movements,m=new pf.Movements(bot);
    m.canDig=false;m.allow1by1towers=false;m.scafoldingBlocks=[];
    finder.setMovements(m);
    const target=new pf.goals.GoalFollow(e,r);
    // A finite follow. Mineflayer's dynamic goals otherwise run forever.
    let cause;
    const stop=()=>{
        try{same(bot,e);}catch(err){cause=err;}
        if(cause||distance()<=r)finder.setGoal(null);
    };
    const timer=setInterval(stop,100);
    try{
        while(distance()>r+.25){
            same(bot,e);
            try{await finder.goto(target);}
            catch(err){if(cause)throw cause;if(distance()>r+.25)throw err;}
            if(distance()>r+.25&&target.isEnd(bot.entity.position.floored())){
                if(r<=2)aim(bot,e,false);
                break;
            }
        }
        same(bot,e);
        return inspect(bot,e);
    }finally{
        clearInterval(timer);
        if(finder.goal===target)finder.setGoal(null);
        if(previous)finder.setMovements(previous);
    }
}
async function press(bot,e,method){
    const hit=method==='attack';
    if(!hit)installRiding(bot);
    if(method==='mount'&&bot.vehicle)throw Error('Already riding.');
    await bot.lookAt(aim(bot,e,hit),true);
    same(bot,e);aim(bot,e,hit);
    if(hit)bot.attack(e);
    else{
        // Use the same main-hand interaction for items, animals and vehicles.
        // Mineflayer's activateEntity aims at a fixed height even for small mobs.
        bot._client.write('use_entity',{target:e.id,mouse:0,hand:0,sneaking:!!bot.getControlState('sneak')});
        bot.swingArm();
    }
    if(method==='mount'){
        for(let i=0;i<25&&!bot.vehicle&&!bot.interrupt_code;i++)await new Promise(r=>setTimeout(r,50));
        if(bot.vehicle!==e)throw Error('Mount not confirmed. Check item, saddle or harness and available seats.');
        return inspect(bot,e);
    }
    return {sent:true,id:e.id};
}

export async function interactCall(bot,method,[x,y,z,side,half,offhand]){
    switch(method){
        case 'held':return item(bot.heldItem);
        case 'offhand':return item(bot.inventory.slots[45]);
        case 'vehicle':return inspect(bot,bot.vehicle);
        case 'inspect':return inspect(bot,bot.entities[x]);
        case 'approach':return approach(bot,resolve(bot,x),y);
        case 'attack':case 'interact':case 'mount':return press(bot,resolve(bot,x),method);
        case 'dismount':return dismount(bot);
        case 'drive':return drive(bot,x,y);
        case 'wear':case 'unequip':{
            const dest=method==='wear'?y:x;
            if(!hands.includes(dest))throw Error('Invalid equipment slot.');
            if(method==='unequip')await bot.unequip(dest);
            else{
                const stack=bot.inventory.items().find(i=>i.name===x);
                if(!stack)throw Error('No '+x+' in inventory.');
                await bot.equip(stack,dest);
            }
            return item(bot.heldItem);
        }
        case 'dig':{
            if(bot.vehicle)throw Error('Dismount first.');
            const b=bot.blockAt(new Vec3(x,y,z));
            if(!b||!b.diggable||!bot.canDigBlock(b))throw Error('Cannot reach or mine this block.');
            const p=eye(bot),d=b.position.offset(.5,.5,.5).minus(p);
            const seen=bot.world.raycast(p,d.normalize(),4.5);
            if(!seen?.position.equals(b.position))throw Error('Obstructed or out of reach.');
            await bot.dig(b,true);
            return {before:b.name,after:bot.blockAt(b.position)?.name};
        }
        case 'place':case 'activateBlock':{
            if(!Object.hasOwn(faces,side))throw Error('Choose a block face.');
            if(bot.vehicle)throw Error('Dismount first.');
            const b=bot.blockAt(new Vec3(x,y,z)),origin=eye(bot);
            if(!b||b.name==='air')throw Error('No block there.');
            const normal=new Vec3(...faces[side]),p=b.position.offset(.5,.5,.5).plus(normal.scaled(.5));
            if(origin.distanceTo(p)>4.5||!clear(bot,origin,p))throw Error('Block face out of reach or obstructed.');
            if(method==='place'){
                if(!['top','bottom'].includes(half))throw Error('Choose top or bottom placement.');
                await bot._placeBlockWithOptions(b,normal,{half,offhand,forceLook:true,swingArm:offhand?'left':'right'});
                return {placed:bot.blockAt(b.position.plus(normal))?.name};
            }
            await bot.activateBlock(b,normal,new Vec3(.5,.5,.5).plus(normal.scaled(.5)));
            return {sent:true,block:b.name};
        }
        default:throw Error('Unknown interaction');
    }
}
