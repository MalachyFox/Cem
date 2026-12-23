// One pass over a bounded patch. Account for actual gains, not goals reached
// or items despawning. A moving or unreachable stack must not block the rest.
export async function collectDrops(bot,radius=8,pf){
    if(!Number.isFinite(radius)||radius<1||radius>24)throw Error('Collect within 1..24 blocks.');
    if(bot.vehicle||bot.currentWindow)throw Error('Dismount and close the menu first.');
    const origin=bot.entity.position.clone(),dimension=bot.game.dimension;
    const counts=()=>{
        const bag={};
        for(const i of bot.inventory.items())bag[i.name]=(bag[i.name]||0)+i.count;
        return bag;
    };
    const before=counts(),seen=new Set(),deadline=Date.now()+20000;
    const live=()=>!bot.interrupt_code&&bot.health>0&&bot.game.dimension===dimension&&Date.now()<deadline;
    const distance=e=>bot.entity.position.distanceTo(e.position);
    const nearby=()=>Object.values(bot.entities).filter(e=>e.name==='item'&&e.isValid!==false&&
        e.position&&origin.distanceTo(e.position)<=radius).sort((a,b)=>distance(a)-distance(b));
    const finder=bot.pathfinder,previous=finder.movements;
    const m=new pf.Movements(bot);
    m.canDig=false;m.allow1by1towers=false;m.scafoldingBlocks=[];m.allowParkour=false;
    const unsafe=e=>[0,-1].some(y=>['lava','fire','soul_fire'].includes(bot.blockAt(e.position.offset(0,y,0))?.name));
    const collected=new Set();
    const got=(player,e)=>{if(player===bot.entity&&e?.name==='item')collected.add(e.id);};
    bot.on('playerCollect',got);
    try{
        finder.setMovements(m);
        while(live()){
            const e=nearby().find(e=>!seen.has(e.id)&&!collected.has(e.id));
            if(!e)break;
            seen.add(e.id);
            if(unsafe(e))continue;
            for(const goal of [new pf.goals.GoalFollow(e,1),new pf.goals.GoalBlock(...e.position.floored().toArray())]){
                const valid=()=>live()&&!collected.has(e.id)&&bot.entities[e.id]===e&&e.isValid!==false&&
                    origin.distanceTo(e.position)<=radius&&!unsafe(e);
                if(!valid())break;
                const until=Date.now()+3500;
                const watch=setInterval(()=>{
                    if(finder.goal===goal&&(!valid()||Date.now()>=until))finder.setGoal(null);
                },60);
                try{
                    await finder.goto(goal);
                }catch(error){
                    if(!live()||!valid())break;
                    if(!['NoPath','Timeout','GoalChanged','PathStopped'].includes(error.name))throw error;
                }finally{
                    clearInterval(watch);
                    if(finder.goal===goal)finder.setGoal(null);
                }
                if(live())await new Promise(resolve=>setTimeout(resolve,180));
            }
        }
        if(live()&&seen.size)await new Promise(resolve=>setTimeout(resolve,120));
    }finally{
        bot.off('playerCollect',got);
        if(previous)finder.setMovements(previous);
    }
    const gained={};
    for(const [name,n] of Object.entries(counts()))if(n>(before[name]??0))gained[name]=n-(before[name]??0);
    const remaining=nearby().filter(e=>!collected.has(e.id));
    return {pickedUp:collected.size>0||Object.keys(gained).length>0,gained,remaining:remaining.length,
        left:remaining.slice(0,10).map(e=>({id:e.id,name:e.getDroppedItem?.()?.name,position:e.position})),interrupted:!live()};
}
