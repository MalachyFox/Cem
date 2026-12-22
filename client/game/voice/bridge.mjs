import net from 'node:net';
import {render,transcribe,warmup,cooldown} from './audio.mjs';

export function voiceBridge({heard,roster,onPlayback,onStatus,settings=process.env,shared=false}){
    const key=settings.CEM_VOICE_KEY;
    const port=Number(settings.CEM_VOICE_PORT);
    let playback,socket, ready=false, active=false, speaking=false;
    let work=new AbortController(),closed=false;
    const pending=new Set();
    let input=Promise.resolve();
    const queue=[];
    const send=(n,data)=>{
        if(!ready || !socket.writable)return;
        const header=Buffer.alloc(4);
        header.writeInt32BE(n);
        socket.write(data?Buffer.concat([header,data]):header);
    };
    function interrupt(){
        work.abort();work=new AbortController();
        pending.clear();
        queue.length=0;speaking=false;playback=null;
        if(active)send(-3);
    }
    function listen(frame){
        if(!active)return;
        const user=frame.subarray(0,16).toString('ascii').replace(/\0+$/,'');
        if(!/^[A-Za-z0-9_]{3,16}$/.test(user))return;
        const pcm=frame.subarray(16);
        if(pending.size>=5){console.log('CEM_SKIP audio_backlog');return;}
        const at=Date.now(),signal=work.signal;
        // Serialize recognition, but never wait on a game task or discard a
        // complete sentence because a second clip arrived while decoding.
        const job=input.then(async()=>{
            if(signal.aborted)return;
            const text=await transcribe(pcm,signal);
            if(!active || signal.aborted)return;
            if(!text){console.log('CEM_SKIP',text===null?'no_speech':'empty_audio');return;}
            Promise.resolve(heard(text,user,at)).catch(e=>console.error('Cem voice turn:',e.message));
        }).catch(e=>{if(!signal.aborted)console.error('Cem voice input:',e.message);})
          .finally(()=>pending.delete(job));
        pending.add(job);
        input=job;
    }
    async function pump(){
        if(!active||speaking||!queue.length)return;
        speaking=true;
        const signal=work.signal;
        try{
            const item=queue.shift();
            const data=await render(item.text,signal);
            const header=Buffer.alloc(16);
            header.write(item.user,'ascii');
            if(!signal.aborted&&active){
                send(data.length+16,Buffer.concat([header,data]));
                if(shared)playback={...item,ms:data.length/96};
                else onPlayback?.(item.user,data.length/96,item.text);
                if(item.at)console.log('CEM_VOICE_SENT ms='+ (Date.now()-item.at));
            }
        }catch(e){
            if(!signal.aborted){
                console.error('Cem speech:',e.message);
                speaking=false;
                pump();
            }
        }
    }
    function speak(text,user,at){
        if(!active || !text || !user || !/^[A-Za-z0-9_]{3,16}$/.test(user) || queue.length>=3)return;
        const clean=String(text).replace(/§.|[\x00-\x1f\x7f*_~]/g,' ').replace(/\s+/g,' ').trim().slice(0,220);
        if(clean&&!/^[!/]/.test(clean)){queue.push({text:clean,user,at});pump();return true;}
    }
    function control(n){
        switch(n){
        case -1: ready=true;send(-1);break;
        case -2: active=true;onStatus?.(true);console.log('CEM_VOICE_READY');if(!shared)void warmup();break;
        case -3: active=false;onStatus?.(false);interrupt();break;
        case -4:case -5:case -7:console.log('CEM_SKIP',n===-7?'over_12_seconds':'audio_input');break;
        case -9:
            if(playback)onPlayback?.(playback.user,playback.ms,playback.text);
            playback=null;break;
        case -6:playback=null;speaking=false;pump();break;
        default:socket.destroy();
        }
    }
    function connect(){
        if(closed)return;
        let buf=Buffer.alloc(0);
        socket=net.createConnection({host:'127.0.0.1',port});
        socket.setNoDelay(true);
        socket.on('connect',()=>socket.write(Buffer.from(key,'hex')));
        socket.on('data',data=>{
            buf=Buffer.concat([buf,data]);
            while(buf.length>=4){
                const n=buf.readInt32BE(0);
                // Server-only position frames share this authenticated stream.
                // They are never passed into speech recognition.
                if(n===-8){
                    if(buf.length<8)break;
                    const size=buf.readUInt32BE(4);
                    if(size>16384){socket.destroy();return;}
                    if(buf.length<8+size)break;
                    roster?.(buf.subarray(8,8+size).toString('ascii'));
                    buf=buf.subarray(8+size);continue;
                }
                if(n>1152016 || (n>0&&(n%2||n<=16))){socket.destroy();return;}
                if(n>buf.length-4)break;
                if(n>0)listen(buf.subarray(4,4+n));
                else control(n);
                buf=buf.subarray(4+Math.max(n,0));
            }
        });
        socket.on('error',()=>{});
        socket.on('close',()=>{
            roster?.('');
            ready=false;
            active=false;onStatus?.(false);interrupt();
            if(!closed)setTimeout(connect,2000).unref();
        });
    }
    if(key&&port)connect();
    return {interrupt,speak,active:()=>active,close(){closed=true;active=false;onStatus?.(false);interrupt();socket?.destroy();if(!shared)cooldown();}};
}
