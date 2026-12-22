import {freshAt} from './perception.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
export async function glide(bot){
    const me=bot.entity,gear=bot.inventory.slots[bot.getEquipmentDestSlot('torso')];
    if(me.elytraFlying)return true;
    if(gear?.name!=='elytra'||gear.durabilityUsed>=gear.maxDurability-1)throw Error('Equip a usable elytra on the torso first.');
    if(me.onGround||me.isInWater||bot.vehicle)throw Error('Glide while falling in air.');
    // Protocol 773 uses start_fall_flying. The bundled helper uses a different action name.
    bot._client.write('entity_action',{entityId:me.id,actionId:'start_fall_flying',jumpBoost:0});
    for(let i=0;i<16&&!me.elytraFlying&&!bot.interrupt_code;i++)await sleep(50);
    if(!me.elytraFlying)throw Error('Server did not confirm gliding.');
    return true;
}
export async function fish(bot,seconds=42){
    if(bot.heldItem?.name!=='fishing_rod')throw Error('Equip a fishing rod first.');
    if(seconds<1||seconds>90)throw Error('Fishing timeout must be 1 to 90 seconds.');
    let bobber,bite=false,gone=false;
    const spawn=p=>{
        if(p.objectData===bot.entity.id&&p.type===bot.registry.entitiesByName.fishing_bobber.id)bobber=bot.entities[p.entityId];
    };
    const removal=e=>{if(e===bobber)gone=true;};
    const particle=p=>{
        if(!bobber||gone||bite||bot.interrupt_code||bot.heldItem?.name!=='fishing_rod')return;
        if(p.amount!==6||!['fishing','bubble'].includes(p.particle?.type))return;
        if(Math.hypot(p.x-bobber.position.x,p.z-bobber.position.z)>1.23)return;
        bite=true;bot.activateItem();
    };
    const counts=()=>{const out={};for(const i of bot.inventory.items())out[i.name]=(out[i.name]||0)+i.count;return out;};
    const initial=counts(),start=Date.now();
    bot._client.on('spawn_entity',spawn);bot._client.on('world_particles',particle);bot.on('entityGone',removal);
    try{
        bot.activateItem();
        while(!bite&&!gone&&!bot.interrupt_code&&Date.now()-start<seconds*1000){
            await sleep(50);
            if(!bobber&&Date.now()-start>2200)throw Error('No owned bobber appeared. Check cast and rod.');
        }
        if(bite)await sleep(1100);
        return {bite,changed:Object.entries(counts()).filter(([k,n])=>n>(initial[k]||0)).map(([name,n])=>({name,count:n-(initial[name]||0)}))};
    }finally{
        bot._client.off('spawn_entity',spawn);bot._client.off('world_particles',particle);bot.off('entityGone',removal);
        if(bobber&&!gone&&!bite&&bot.heldItem?.name==='fishing_rod')bot.activateItem();
    }
}

export const types=['inventory','entity','hurt','dead','gone','block','mount','dismount','window','sound','pickup','health'];
const names={inventory:'setSlot',entity:'entityUpdate',hurt:'entityHurt',dead:'entityDead',gone:'entityGone',block:'blockUpdate',window:'windowOpen',pickup:'playerCollect',sound:'soundEffectHeard'};
export function nextEvent(bot,events,target,timeout){
    if(!events?.length||!events.every(t=>types.includes(t))||!Number.isInteger(timeout)||timeout<1||timeout>600)
        throw Error('Choose known events and a timeout of 1..600 ticks.');
    return new Promise(resolve=>{
        const off=[],end=Date.now()+timeout*50;
        function done(value){for(const remove of off)remove();clearInterval(timer);resolve(value);}
        const timer=setInterval(()=>{if(bot.interrupt_code||Date.now()>=end)done(null);},50);
        for(const type of new Set(events)){
            const fn=(e,second,third)=>{
                if(type==='inventory')return done({type,slot:e,name:third?.name,count:third?.count});
                if(type==='block'){const seen=freshAt(bot,second?.position);if(!seen)return;return done({type,position:seen.position,name:seen.name});}
                if(type==='sound')return done({type,name:e,position:second});
                if(type==='health')return done({type,health:bot.health,food:bot.food});
                if(type==='window')return done({type,screen:e?.type});
                if(type==='mount')e=bot.vehicle;
                if(target&&e?.id!==target)return;
                done({type,id:e?.id,name:e?.name,position:e?.position});
            };
            const source=type==='inventory'?bot.inventory:bot;
            const key=type==='inventory'?'updateSlot':names[type]??type;
            source.on(key,fn);off.push(()=>source.off(key,fn));
        }
    });
}
