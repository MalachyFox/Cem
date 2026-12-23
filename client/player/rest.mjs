// A bed click is an intentional break. Other memory warnings still require
// the player to choose shelter and explicitly prepare a break.
export function memoryBreak({bot,job,book,alerts,announce,compact,hostile,review,now=Date.now}){
    let request,armed,closed=false,hurtAt=-Infinity,compacting=false;
    let forced=false,shrouded=false;
    // A warning, a spoken heads-up and the vanilla sleep animation have
    // independent lifetimes. Only a real memory break drives the viewer.
    function publish(trigger,at=now()){
        const active=!closed&&(compacting||forced);
        if(active===shrouded)return;
        shrouded=active;
        bot.emit('cem:compaction',{active,trigger,at});
    }
    function automaticPhase(active){
        forced=active;
        publish('automatic');
    }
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
        if(trigger!=='bed')alerts.post({memoryBreak:'Compaction due. Use a sheltered Overworld bed or get safe and use compact_memory.'});
        console.log('CEM_COMPACT due',trigger);
        return request.promise;
    }
    function prepare({announcement,note}){
        if(!request||closed)throw Error('No scheduled memory break.');
        if(armed||compacting)throw Error('Break already prepared. End your turn.');
        const problem=danger();if(problem)throw Error(problem);
        if(!note?.trim()||note.length>240||!book.record({key:'resume_point',fact:note}))throw Error('Leave a short factual note about your next step.');
        const line=announce(announcement);
        armed={line,note,health:bot.health,at:mePosition(),dim:bot.game.dimension};
        return {queued:true,next:'Finish this turn. If danger intervenes, take care of it first.'};
    }
    function mePosition(){return bot.entity.position.clone()}
    function cancel(){armed=null}
    function onBed(p,clickedAt){
        if(closed||compacting||bot.game?.dimension!=='overworld')return;
        book.bed();
        if(!request)return;
        cancel();
        const {goal,note}=job();
        const where='Overworld bed at '+p.x+', '+p.y+', '+p.z+'.';
        const resume=[where,goal,note].filter(Boolean).join(' ').slice(0,240);
        const saved=book.record({key:'resume_point',fact:resume});
        if(!saved)book.record({key:'resume_point',fact:where});
        void runCompact(saved?resume:where,true,clickedAt);
    }
    // Mineflayer uses activateBlock both for a daytime spawn click and for
    // sleep. A rejected activation must not interrupt an active model turn.
    const activate=bot.activateBlock;
    async function activateWithBed(block,...args){
        const bed=bot.game?.dimension==='overworld'&&block?.position&&/^(?:bed|[a-z_]+_bed)$/.test(block.name);
        // activateBlock awaits the look, sends use-on-block and swings the
        // arm. Capture the click here, never when the look begins.
        const result=await activate.call(this,block,...args);
        if(bed&&result!==false)onBed(block.position,now());
        return result;
    }
    if(activate)bot.activateBlock=activateWithBed;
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
        await runCompact(plan.note,false);
    }
    async function runCompact(note,bed,at=now()){
        const pending=request;
        compacting=true;
        try{
            const running=compact(bed);
            publish(bed?'bed':'manual',at);
            const ok=await running;
            if(closed||request!==pending)return;
            if(!ok)return defer('Compaction was interrupted.');
            request=null;
            pending.resolve(true);
            alerts.post({memoryBreak:'Complete.',resume:note,lastPeriod:review?.()});
        }catch(error){
            if(!closed&&request===pending){
                request=null;pending.reject(error);
                alerts.post({memoryBreak:'Compaction did not finish. Keep playing, the journal will retry.'});
            }
        }finally{compacting=false;publish(bed?'bed':'manual');}
    }
    function automatic(){
        // A forced compaction beat the planned break. Do not repeat it.
        if(closed)return;
        cancel();
        const pending=request;request=null;
        pending?.resolve(true);
        alerts.post({memoryBreak:'Automatic compaction complete.',lastPeriod:review?.()});
    }
    return {request:requestBreak,prepare,afterTurn,cancel,automatic,automaticPhase,
        context:()=>request?{memoryBreak:compacting?'compacting':armed?'announcing':'due. Use a sheltered Overworld bed or compact_memory in safety.'}:{},
        close(){
            closed=true;publish('close');cancel();request?.resolve(false);request=null;
            bot.off('entityHurt',hurt);
            if(bot.activateBlock===activateWithBed)bot.activateBlock=activate;
        }};
}
