import {knownTerrain} from './perception.mjs';
export * from '../game/src/agent/library/world.js';
export function getDay(bot) {
    const index=bot.time?.day;
    return Number.isSafeInteger(index)?{index,ordinal:index+1}:null;
}

export function getTimeOfDay(bot) {
    const ticks=bot.time?.timeOfDay;
    if (!Number.isFinite(ticks)) return null;
    const minutes=(Math.floor(ticks*60/1000)+360)%1440;
    const pad=n=>String(n).padStart(2,'0');
    return {clock:pad(Math.floor(minutes/60))+':'+pad(minutes%60),ticks};
}

export function getWeather(bot) {
    if (bot.thunderState>0) return 'thunderstorm';
    return bot.isRaining||bot.rainState>0?'precipitation':'clear';
}



// Row-major surface map around the player. Unknown columns stay null.
export const getTerrain=knownTerrain;
export const getFacing=bot=>({yaw:bot.entity.yaw,pitch:bot.entity.pitch,eyeHeight:bot.entity.eyeHeight});
export const getDimension=bot=>bot.game.dimension;
export {getTarget,getVisibleBlocks} from './sight.mjs';
