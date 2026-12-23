// Ordinary QuickJS sources. A saved revision shadows the starter by name.
const sources=[];
function starter(name,label,fn){
    const source=fn.toString();
    sources.push({id:'base.'+name,name,label,version:1,code:source.slice(source.indexOf('{')+1,-1).trim()});
}
starter('useOn','{id,item} Approach one individual and use an item. Check for effects.',async()=>{
    await bot.approach(args.id,2);
    await bot.equip(args.item);
    const before=bot.heldItem;
    await bot.interact(args.id);
    await bot.waitForTicks(6);
    return {before,after:bot.heldItem,target:bot.inspect(args.id)};
});
starter('tame','{id,item,count} Try up to count items on a tameable animal and inspect it.',async()=>{
    for(let i=0;i<(args.count??8);i++){
        const animal=bot.inspect(args.id);
        if(!animal||animal.tamed||animal.tamed===undefined)return animal;
        const result=await use("useOn",args);
        if(result.target?.tamed||!result.after)return result;
    }
    return bot.inspect(args.id);
});
starter('hunt','{id,weapon?,hits?} Pursue one mob. Stop if lost, tamed or dead. Check drops separately.',async()=>{
    if(args.weapon)await bot.equip(args.weapon);
    const report={id:args.id,attempts:0};
    for(let i=0;i<(args.hits??16);i++){
        const e=bot.inspect(args.id);
        if(!e||e.health===0||e.tamed)break;
        await bot.approach(e,2);
        try{await bot.attack(e);report.attempts++;}
        catch(err){if(!String(err).includes('outside reach'))throw err;}
        await bot.waitForTicks(bot.heldItem?.name.endsWith('_axe')?23:14);
        report.health=bot.inspect(e)?.health;
        if(report.health===0)break;
    }
    return {...report,target:bot.inspect(args.id)};
});
starter('selfDefense','{radius?} Defend against nearby hostiles using the combat helper. Can be replaced.',async()=>{
    return await skills.defendSelf(bot,args.radius??8);
});
starter('counter','{event} Respond to a mob that hit me. Close combat or shield, no blind pursuit.',async()=>{
    const source=args.event?.attacker;
    if(!source)return {noSource:true};
    const target=()=>bot.inspect(source.id);
    const valid=e=>e&&e.name===source.name&&e.type!=='player'&&!e.username&&!e.tamed&&e.health>0&&bot.health>0;
    const first=target();
    if(!valid(first))return {ignored:source.name};
    const bag=bot.inventory.items();
    const weapons=bag.filter(i=>/_(sword|axe)$/.test(i.name)||i.name==='trident');
    const rank=i=>({wooden:1,golden:1,stone:2,iron:3,diamond:4,netherite:5,trident:3}[i.name.split('_')[0]]||0)+(i.name.endsWith('sword')?.5:0);
    const weapon=weapons.sort((a,b)=>rank(b)-rank(a))[0];
    if(weapon&&weapon.name!==bot.heldItem?.name)await bot.equip(weapon.name);
    let swings=0,blocked=false;
    for(let i=0;i<6;i++){
        const e=target();
        if(!valid(e))break;
        if(e.distance>3.25||e.name==='creeper'){
            if(!bot.vehicle&&(bot.offhand?.name==='shield'||bag.some(i=>i.name==='shield'))){
                if(bot.offhand?.name!=='shield')await bot.equip('shield','off-hand');
                await bot.lookAt({...e.position,y:e.position.y+e.height*.65});
                bot.activateItem(true);
                try{await bot.waitForTicks(22);blocked=true;}finally{bot.deactivateItem();}
            }
            break;
        }
        try{await bot.attack(e);swings++;}catch{break;}
        await bot.waitForTicks(bot.heldItem?.name.endsWith('_axe')?22:13);
    }
    return {source:source.name,swings,blocked,remaining:target()?.health};
});
starter('gatherDrops','{radius?} Gather reachable drops near here, returning inventory gains and leftovers.',async()=>{
    if(bot.vehicle||bot.status().oxygen<7)return {skipped:'mounted or low air'};
    if(world.getNearbyEntities(bot,6).some(e=>e.hostile))return {skipped:'threat nearby'};
    return await skills.collectDrops(bot,args.radius??args.event?.radius??12);
});
starter('fish','{point:{x,y,z},timeout?} Cast once toward water and report inventory gains.',async()=>{
    await bot.equip('fishing_rod');
    await bot.lookAt(args.point);
    await bot.waitForTicks(3);
    return bot.fish(args.timeout??42);
});
starter('bow','{id} Draw, aim at one visible mob and release. Check target health.',async()=>{
    const target=bot.inspect(args.id);
    if(!target||target.health==null||target.tamed||target.username)throw Error('Choose a wild mob.');
    if(!bot.inventory.items().some(i=>i.name.endsWith('arrow')))throw Error('Need an arrow.');
    await bot.equip('bow');
    function aim(){
        const e=bot.inspect(args.id);
        if(!e||e.health<=0||e.tamed||e.username)throw Error('Lost target');
        const {x,y,z}=e.position;
        const aimPoint=new Vec3(x,y+e.height*.55+e.distance*e.distance*.003,z);
        const from=bot.entity.position;
        const nearby=world.getNearbyEntities(bot,Math.min(96,e.distance+2));
        const steps=Math.ceil(e.distance*4);
        for(let i=1;i<steps;i++){
            const t=i/steps,px=from.x+(x-from.x)*t,pz=from.z+(z-from.z)*t,py=from.y+1.62+(aimPoint.y-from.y-1.62)*t;
            if(i>3&&nearby.some(a=>(a.username||a.tamed)&&a.distance>.05&&Math.hypot(a.position.x-px,a.position.z-pz)<.85&&Math.abs(a.position.y+.9-py)<1.4))throw Error('Someone is in the way.');
            if(bot.blockAt(new Vec3(px,py,pz))?.boundingBox==='block')throw Error('Obstructed shot.');
        }
        bot.lookAt(aimPoint);
    }
    aim();bot.activateItem();await bot.waitForTicks(23);
    try{aim();}catch(e){bot.cancelUse();throw e;}
    await bot.waitForTicks(2);bot.deactivateItem();
    await bot.waitForTicks(Math.ceil(target.distance/2)+5);
    return {before:target.health,after:bot.inspect(args.id)?.health};
});
export const starters=sources;
