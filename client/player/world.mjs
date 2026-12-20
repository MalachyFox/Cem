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
export function getTerrain(bot,radius=6){
    if(!Number.isInteger(radius)||radius<1||radius>16)throw Error('Radius 1..16');
    const p=bot.entity.position.floored(),rows=[];
    for(let z=-radius;z<=radius;z++){
        const row=[];rows.push(row);
        for(let x=-radius;x<=radius;x++){
            const chunk=bot.world.getColumn((p.x+x)>>4,(p.z+z)>>4);
            let cell=null;
            if(chunk){
                const q=p.offset(x,0,z);q.x&=15;q.z&=15;
                for(q.y=Math.min(p.y+9,bot.game.minY+bot.game.height-1);q.y>=Math.max(p.y-14,bot.game.minY);q.y--){
                    const b=bot.registry.blocksByStateId[chunk.getBlockStateId(q)];
                    if(b&&(b.boundingBox==='block'||b.name==='water'||b.name==='lava')){
                        cell=[q.y,b.name];break;
                    }
                }
            }
            row.push(cell);
        }
    }
    return {x0:p.x-radius,z0:p.z-radius,rows};
}
export const getFacing=bot=>({yaw:bot.entity.yaw,pitch:bot.entity.pitch,eyeHeight:bot.entity.eyeHeight});
export const getDimension=bot=>bot.game.dimension;
export {getTarget,getVisibleBlocks} from './sight.mjs';
