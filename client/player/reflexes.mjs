// Bindings live in projects.json. Only in-world data crosses into the skill VM.
export const triggers=['attacked','hurt','itemsNearby','pickup','health'];
// Only for a new player profile. Existing players own their scripts and bindings.
export function starterReactions(book){
    return [
        subscription({name:'counter',event:'attacked',handler:'counter',policy:'interrupt',radius:8},book),
        subscription({name:'gatherDrops',event:'itemsNearby',handler:'gatherDrops',policy:'idle',radius:10},book)
    ];
}
export function subscription({name,event,handler,policy,radius},book){
    if(!/^[a-zA-Z][\w.-]{0,43}$/.test(name)||typeof name!=='string')throw Error('Choose a short reflex name.');
    if(!triggers.includes(event)||!['idle','interrupt'].includes(policy))throw Error('Unknown event or policy.');
    if(!Number.isFinite(radius)||radius<1||radius>24)throw Error('Radius must be 1..24.');
    if(typeof handler!=='string'||!handler.trim())throw Error('Supply a saved skill name or a JS body.');
    const text=handler.trim();
    let skill=text;
    if(!/^[\w.-]+$/.test(text)){
        skill='on.'+name;
        book.save('On '+event+' (args.event)',text,'Event handler',skill);
    }
    const entry=book.read(skill);
    if(!entry?.name||!entry.code||entry.name!==skill)throw Error('Choose an existing named skill or write a JS body.');
    return {name,kind:'event',event,scope:'persistent',radius,
        reaction:{skill,follow:true,policy,args:{}}};
}

// React to the actual damage source immediately. Keep a short retry window
// for a busy body. Never hold on to an attacker across lives or dimensions.
export function localEvents({bot,all,now,enabled,launch}){
    const pending=new Map(),drops=new Map();
    let compacting=false;
    const own=e=>e&&e===bot.entity;
    const describe=e=>({id:e.id,name:e.name,position:e.position?.clone?.()??e.position});
    function enqueue(type,data,source){
        if(!enabled())return;
        for(const w of all()){
            if(w.kind!=='event'||w.event!==type)continue;
            const event={watch:w.name,kind:type,at:now(),dimension:bot.game.dimension,...data};
            pending.set(w,{event,source});
            dispatch(w);
        }
    }
    function dispatch(w){
        const task=pending.get(w);
        if(!task||task.busy||task.retry>now())return;
        const {event,source}=task;
        const valid=()=>pending.get(w)===task&&enabled()&&all().includes(w)&&
            event.dimension===bot.game.dimension&&now()-event.at<1400&&
            (!source||bot.entities[source.id]===source&&source.isValid!==false);
        if(!valid()){pending.delete(w);return;}
        task.busy=true;
        Promise.resolve().then(()=>valid()&&launch(w,event,valid)).then(started=>{
            if(pending.get(w)!==task)return;
            if(started||!valid())pending.delete(w);
            else {task.busy=false;task.retry=now()+100;}
        }).catch(()=>{if(pending.get(w)===task)pending.delete(w);});
    }
    function hurt(victim,source){
        if(!own(victim))return;
        const known=source&&source!==victim&&source.isValid!==false&&source.position&&bot.entities[source.id]===source;
        const data={health:bot.health,attacker:known?describe(source):null};
        if(known)enqueue('attacked',data,source);
        enqueue('hurt',data);
    }
    function pickup(player,item){
        if(own(player)&&item)enqueue('pickup',{item:{...describe(item),stack:stack(item)}});
    }
    function stack(e){const s=e.getDroppedItem?.();return s&&{name:s.name,count:s.count};}
    function health(){enqueue('health',{health:bot.health,food:bot.food});}
    const reset=()=>{pending.clear();drops.clear();};
    const listeners={entityHurt:hurt,playerCollect:pickup,health,death:reset,respawn:reset,
        'cem:compaction':e=>{compacting=e.active;}};
    for(const [key,fn] of Object.entries(listeners))bot.on?.(key,fn);
    function tick(){
        if(!enabled())return;
        for(const w of pending.keys())dispatch(w);
        for(const w of drops.keys())if(!all().includes(w))drops.delete(w);
        if(compacting||bot.vehicle||bot.currentWindow)return;
        for(const w of all()){
            if(w.kind!=='event'||w.event!=='itemsNearby')continue;
            const at=now(),dim=bot.game.dimension;
            let s=drops.get(w);
            if(s?.busy||s?.next>at)continue;
            if(!s||s.dim!==dim){s={dim,seen:new Set()};drops.set(w,s);}
            s.next=at+350;
            const close=Object.values(bot.entities).filter(e=>e.name==='item'&&e.isValid!==false&&
                e.position&&e.position.distanceTo(bot.entity.position)<=w.radius);
            const ids=new Set(close.map(e=>e.id));
            for(const id of s.seen)if(!ids.has(id))s.seen.delete(id);
            if(!close.some(e=>!s.seen.has(e.id)))continue;
            const event={watch:w.name,kind:w.event,at,dimension:dim,radius:w.radius,
                items:close.slice(0,24).map(e=>({...describe(e),stack:stack(e)}))};
            const valid=()=>drops.get(w)===s&&enabled()&&all().includes(w)&&dim===bot.game.dimension&&
                close.some(e=>bot.entities[e.id]===e&&e.isValid!==false&&e.position.distanceTo(bot.entity.position)<=w.radius);
            s.busy=true;
            // A busy idle-only reaction must not consume the encounter.
            Promise.resolve().then(()=>valid()&&launch(w,event,valid)).then(started=>{
                if(started)for(const id of ids)s.seen.add(id);
            }).catch(()=>{}).finally(()=>{s.busy=false;});
        }
    }
    return {reset,tick,close(){reset();for(const [key,fn] of Object.entries(listeners))bot.off?.(key,fn);}};
}
