// Each player has a separate game connection, memory, Codex thread and scripts.
// Only the host deals with speech workers. No model output becomes a host command.
export function sharedVoice({heard,roster,onPlayback},near,channel=process){
    let active=false,pending=0;
    const send=message=>{if(channel.connected)channel.send(message,()=>{});};
    function receive(m){
        if(m?.voice==='status')active=m.active;
        if(m?.voice==='roster')roster(m.text);
        if(m?.voice==='playback')onPlayback(m.user,m.ms);
        if(m?.voice==='accepted')pending=Math.max(0,pending-1);
        if(m?.voice==='heard'||(m?.voice==='peer'&&near(m.user))){
            Promise.resolve(heard(m.text,m.user,m.at)).catch(e=>console.warn('Voice input:',e.message));
        }
    }
    channel.on('message',receive);
    send({voice:'ready'});
    return {
        speak(text,user,at){
            if(!active||!channel.connected||pending>=3)return false;
            pending++;
            send({voice:'say',text,user,at});
            return true;
        },
        interrupt(){pending=0;send({voice:'interrupt'});},
        close(){channel.off('message',receive);}
    };
}

export function voiceTeam(children,settings,open){
    const bridges=new Map();
    const send=(child,m)=>{if(child.connected)child.send(m,()=>{});};
    const listeners=[];
    for(const [name,child] of children){
        const bridge=open({
            shared:true,settings:settings.get(name),
            roster:text=>send(child,{voice:'roster',text}),
            heard:(text,user,at)=>send(child,{voice:'heard',text,user,at}),
            onStatus:active=>send(child,{voice:'status',active}),
            onPlayback(user,ms,text){
                send(child,{voice:'playback',user,ms});
                // Each receiver independently checks the speaker's live entity
                // and distance, including when the line was addressed to a human.
                for(const other of children.values())if(other!==child)
                    send(other,{voice:'peer',user:name,text,at:Date.now()});
            }
        });
        bridges.set(name,bridge);
        const receive=m=>{
            if(m?.voice==='ready')send(child,{voice:'status',active:bridge.active()});
            if(m?.voice==='interrupt')bridge.interrupt();
            if(m?.voice==='say'){
                const ok=bridge.speak(m.text,m.user,m.at);
                send(child,{voice:'accepted',ok:!!ok});
                if(!ok)console.warn(name,'voice unavailable or busy');
            }
        };
        child.on('message',receive);
        listeners.push(()=>child.off('message',receive));
    }
    return {close(){
        for(const detach of listeners)detach();
        for(const v of bridges.values())v.close();
    }};
}
