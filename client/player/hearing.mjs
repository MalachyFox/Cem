// Only positional Minecraft packets delivered to this player. No mic, voice
// network traffic, entity list scans, sound files or persistent sound history.
const compass=['E','SE','S','SW','W','NW','N','NE'];
const windowMs=8000;
const urgent=/creeper\.primed|\.explode$|tnt\.primed|\.hurt$|arrow\.hit|\.shoot$|\.attack\./;
const routine=/\.step$|\.swim$|\.ambient$|\.flap$|\.splash$|item\.pickup/;

export function hearing(bot,{enabled=()=>true,now=Date.now,alarm}={}){
    const bucket=new Map(),recent=new Map();
    let ready=[],next=now()+windowMs;
    // minecraft-protocol removes one from registry holders. The installed
    // minecraft-data sound table for protocol 773 starts at 1.
    const registry=bot.registry.sounds;
    const offset=registry[0]?0:1;
    function collect(sound,point,volume,source){
        if(!enabled()||!point||!bot.entity?.position||!(volume>0)||source==='music'||source==='voice'||source==='ui')return;
        const name=(sound?.data?.soundName??registry[sound?.soundId+offset]?.name)?.replace(/^minecraft:/,'');
        if(!name||!/^[a-z0-9_.]{1,80}$/.test(name)||/^(music|ui|ambient)\./.test(name))return;
        const p=bot.entity.position,dx=point.x-p.x,dy=point.y-p.y,dz=point.z-p.z;
        const distance=Math.hypot(dx,dy,dz);
        const range=sound?.data?.fixedRange??16*Math.max(1,volume);
        if(!Number.isFinite(distance)||distance>Math.min(range,64))return;
        // Near the player's own feet the source is ambiguous.
        if(distance<1.6&&routine.test(name))return;
        const direction=Math.hypot(dx,dz)<1.5?'here':compass[(Math.round(Math.atan2(dz,dx)*4/Math.PI)+8)%8];
        const where=direction+(dy>3?' above':dy< -3?' below':'');
        if(alarm&&distance<=12&&/^(entity\.creeper\.primed|entity\.tnt\.primed|entity\.generic\.explode)$/.test(name)){
            if(!recent.has(name)||now()>=recent.get(name)){
                recent.set(name,now()+2000);
                alarm({danger:name,where,blocks:Math.round(distance),at:now()});
            }
            return;
        }
        const rank=urgent.test(name)?3:source==='hostile'?2:routine.test(name)?0:1;
        const old=bucket.get(name);
        if(!old&&bucket.size>=96&&rank<2)return;
        bucket.set(name,{sound:name,where,blocks:Math.round(distance),count:(old?.count||0)+1,rank,at:now()});
    }
    const placed=p=>collect(p.sound,{x:p.x/8,y:p.y/8,z:p.z/8},p.volume,p.soundCategory);
    const attached=p=>{if(p.entityId!==bot.entity?.id)collect(p.sound,bot.entities[p.entityId]?.position,p.volume,p.soundCategory);};
    const explosion=p=>collect(p.sound,p.center,4,'block');
    const bindings=[['sound_effect',placed],['entity_sound_effect',attached],['explosion',explosion]];
    for(const [event,fn] of bindings)bot._client.on(event,fn);
    function reset(){bucket.clear();recent.clear();ready=[];next=now()+windowMs;}
    bot.on('respawn',reset);
    function tick(){
        const at=now();
        if(at<next)return;
        next=at+windowMs;
        if(!enabled()){reset();return;}
        for(const [key,until] of recent)if(until<=at)recent.delete(key);
        const merged=new Map(ready.filter(e=>at-e.at<24000).map(e=>[e.sound,e]));
        for(const e of bucket.values()){
            if(at-e.at>=24000||recent.has(e.sound))continue;
            e.count+=merged.get(e.sound)?.count||0;
            merged.set(e.sound,e);
        }
        bucket.clear();
        ready=[...merged.values()].sort((a,b)=>b.rank-a.rank||a.blocks-b.blocks||b.at-a.at).slice(0,5);
    }
    function pending(){return enabled()&&ready.some(e=>now()-e.at<24000);}
    function take(){
        if(!pending())return;
        const at=now(),batch=ready.filter(e=>at-e.at<24000);
        ready=[];
        return batch.map(({sound,where,blocks,count,rank,at:last})=>{
            if(rank<2)recent.set(sound,at+(rank===0?30000:14000));
            return {sound,where,blocks,count,secondsAgo:Math.round((at-last)/1000)};
        });
    }
    return {tick,pending,take,reset,close(){
        reset();bot.off('respawn',reset);
        for(const [event,fn] of bindings)bot._client.off(event,fn);
    }};
}
