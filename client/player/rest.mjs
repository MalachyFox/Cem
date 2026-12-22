// Keep journal counters and the bed detector in one place. A journal request
// stays pending until the player chooses shelter and explicitly takes a break.
export function memoryBreak({bot,job,book,alerts,announce,compact,hostile,now=Date.now}){
    let request,armed,closed=false,hurtAt=-Infinity;
    const hurt=e=>{if(e===bot.entity)hurtAt=now()};
    bot.on('entityHurt',hurt);
    function danger(){
        const me=bot.entity;
        if(!me||!(bot.health>0)||bot.isSleeping||job().paused)return 'Wait until awake and able to act.';
        if(job().running||bot.pathfinder?.isMoving?.()||bot.targetDigBlock||bot.currentWindow)return 'Finish the current action and close any open menu.';
        if(!me.onGround||me.isInWater||me.isInLava||me.isOnFire||bot.vehicle||(me.metadata?.[0]&1))return 'Choose dry, stable ground.';
        if(now()-hurtAt<8000)return 'Recently hurt. Deal with the danger first.';
        const eye=me.position.offset(0,me.eyeHeight??1.62,0);
        for(const mob of Object.values(bot.entities)){
            if(!mob?.position||mob===me||mob.isValid===false||mob.position.distanceTo(me.position)>10||!hostile(mob))continue;
            const ray=mob.position.offset(0,(mob.height??1.6)*.6,0).minus(eye);
            const d=ray.norm();
            if(d<1||!bot.world.raycast(eye,ray.scaled(1/d),d))return 'Nearby hostile in the open. Get behind cover.';
        }
    }
    function requestBreak(trigger){
        if(closed)return Promise.resolve(false);
        if(request)return request.promise;
        request=Promise.withResolvers();
        alerts.post({memoryBreak:'Compaction due. Get to shelter, then use compact_memory to tell viewers and save where to resume.'});
        console.log('CEM_COMPACT due',trigger);
        return request.promise;
    }
    function prepare({announcement,note}){
        if(!request||closed)throw Error('No scheduled memory break.');
        if(armed)throw Error('Break already prepared. End your turn.');
        const problem=danger();if(problem)throw Error(problem);
        if(!note?.trim()||note.length>240||!book.record({key:'resume_point',fact:note}))throw Error('Leave a short factual note about your next step.');
        const line=announce(announcement);
        armed={line,note,health:bot.health,at:mePosition(),dim:bot.game.dimension};
        return {queued:true,next:'Finish this turn. If danger intervenes, take care of it first.'};
    }
    function mePosition(){return bot.entity.position.clone()}
    function cancel(){armed=null}
    function defer(reason){
        console.log('CEM_COMPACT postponed',reason);
        alerts.post({memoryBreak:'Postponed. '+reason+' Prepare again once safe.'});
    }
    async function afterTurn(){
        if(!request||!armed||closed)return;
        const plan=armed;
        const spoken=await plan.line;
        if(closed||armed!==plan)return;
        armed=null;
        if(!spoken)return defer('Voice playback was unavailable.');
        const problem=danger();
        if(problem)return defer(problem);
        if(bot.game.dimension!==plan.dim||plan.at.distanceTo(mePosition())>.7||bot.health<plan.health)return defer('Your situation changed.');
        const pending=request;
        try{
            const ok=await compact();
            if(closed)return;
            if(!ok)return defer('Compaction was interrupted.');
            request=null;
            pending.resolve(true);
            alerts.post({memoryBreak:'Complete. Check your surroundings and continue.',resume:plan.note});
        }catch(error){
            if(!closed){
                request=null;pending.reject(error);
                alerts.post({memoryBreak:'Compaction did not finish. Keep playing, the journal will retry.'});
            }
        }
    }
    function automatic(){
        // A forced compaction beat the planned break. Do not repeat it.
        if(!request||closed)return;
        cancel();
        const pending=request;request=null;
        pending.resolve(true);
        alerts.post({memoryBreak:'Already compacted automatically. Check what changed and carry on.'});
    }
    return {request:requestBreak,prepare,afterTurn,cancel,automatic,
        context:()=>request?{memoryBreak:armed?'announcing':'due. Find shelter and use compact_memory.'}:{},
        close(){closed=true;cancel();request?.resolve(false);request=null;bot.off('entityHurt',hurt)}};
}
