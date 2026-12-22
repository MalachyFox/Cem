import {visibleTypes,perceived} from './perception.mjs';
import * as world from './world.mjs';
// Only these reads are callable from conversation. They never start an action,
// control the bot, write to chat or consult the server console.
export const fields={
    facing:world.getFacing,target:world.getTarget,
    time:bot=>world.getTimeOfDay(bot),
    day:bot=>world.getDay(bot),
    biome:bot=>world.getBiomeName(bot),
    weather:bot=>world.getWeather(bot),
    dimension:bot=>bot.game.dimension,
    position:bot=>bot.entity.position.floored(),
    vitals:bot=>({health:bot.health,food:bot.food,oxygen:bot.oxygenLevel}),
    inventory:bot=>world.getInventoryCounts(bot),
    equipment:bot=>Object.fromEntries(['head','torso','legs','feet','off-hand','hand'].map(k=>
        [k,(k==='hand'?bot.heldItem:bot.inventory.slots[bot.getEquipmentDestSlot(k)])?.name||null])),
    nearbyBlocks:bot=>visibleTypes(bot,8),
    players:bot=>bot.playerLocations?.players()??world.getNearbyPlayers(bot,32).filter(e=>e.username!==bot.username)
        .map(e=>({name:e.username,distance:Math.round(e.position.distanceTo(bot.entity.position))})),
    entities:bot=>world.getNearbyEntities(bot,24).filter(e=>e!==bot.entity).slice(0,24)
        .map(e=>({id:e.id,name:e.username||e.name,distance:Math.round(e.position.distanceTo(bot.entity.position))})),
    craftable:bot=>world.getCraftableItems(bot)
};

export function readFields(bot,requested){
    if(!bot?.entity)throw Error('Not in the world');
    if(!Array.isArray(requested)||!requested.length||!requested.every(k=>typeof k==='string'&&Object.hasOwn(fields,k)))throw Error('Choose valid fields');
    bot=perceived(bot);
    const data={at:Date.now()};
    for(const k of new Set(requested)){try{data[k]=fields[k](bot)??null;}catch{data[k]=null;}}
    console.log('CEM_LOOKUP',requested.join(','));
    return data;
}
