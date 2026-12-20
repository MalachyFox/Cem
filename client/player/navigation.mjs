import pf from '../game/node_modules/mineflayer-pathfinder/index.js';

export function route(options,bot){
    const {x,y,z,radius=2}=options;
    if(![x,y,z,radius].every(Number.isFinite)||Math.abs(x)>=30000000||Math.abs(z)>=30000000||y<bot.game.minY||y>=bot.game.minY+bot.game.height||radius<0||radius>16)throw Error('Supply a valid destination and arrival radius 0..16');
    return {x:Math.floor(x),y:Math.floor(y),z:Math.floor(z),radius:Math.floor(radius),dimension:bot.game.dimension};
}
export async function travel(bot,target,checkpoint,track){
    let {x,y,z}=target;
    const {radius,dimension}=target;
    const previous=bot.pathfinder.movements;
    const movements=new pf.Movements(bot);
    movements.canDig=false;movements.allow1by1towers=false;movements.scafoldingBlocks=[];
    bot.pathfinder.setMovements(movements);
    let steps=0,stalls=0,lastAt=0;
    const status=()=>{
        const p=bot.entity.position.floored();
        return {target,position:p,remaining:Math.round(Math.hypot(x-p.x,z-p.z,y-p.y)),legs:steps};
    };
    let reroute=false;
    const update=()=>{
        if(Date.now()-lastAt<600)return;
        lastAt=Date.now();
        if(track){
            const p=track();
            if(!reroute&&(!p||Math.hypot(p.x-x,p.y-y,p.z-z)>6)){
                reroute=true;bot.pathfinder.setGoal(null);
            }
        }
        checkpoint(JSON.stringify(status()));
    };
    bot.on('physicsTick',update);
    try{
        update();
        while(!bot.interrupt_code){
            if(bot.game.dimension!==dimension)throw Error('Changed dimension');
            if(track){
                const latest=track();
                if(!latest)throw Error('Player location unavailable in this dimension');
                ({x,y,z}=latest);Object.assign(target,latest);reroute=false;
            }
            const p=bot.entity.position.floored(),dx=x-p.x,dz=z-p.z,r=Math.hypot(dx,dz);
            if(Math.hypot(dx,dz,y-p.y)<=radius){bot.output+='Arrived '+JSON.stringify(status());return;}
            const step=Math.min(23,Math.max(9,Math.floor((bot.settings?.viewDistance||6)*3)||18));
            const goal=r<=step+6?new pf.goals.GoalNear(x,y,z,radius):
                new pf.goals.GoalNearXZ(Math.round(p.x+dx*step/r),Math.round(p.z+dz*step/r),3);
            try{await bot.pathfinder.goto(goal);}
            catch(e){
                if(bot.interrupt_code)return;
                if(reroute)continue;
                if(++stalls>2)throw Error('Route blocked: '+e.message+' '+JSON.stringify(status()));
                await bot.waitForTicks(8);continue;
            }
            if(bot.entity.position.distanceTo(p)<.6){
                if(++stalls>2)throw Error('Route stalled '+JSON.stringify(status()));
            }else stalls=0;
            ++steps;checkpoint(JSON.stringify(status()));
        }
    }finally{
        bot.off('physicsTick',update);
        if(previous)bot.pathfinder.setMovements(previous);
    }
}
