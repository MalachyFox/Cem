import {spawn} from 'node:child_process';
import path from 'node:path';

// One job at a time on each private stdin/stdout pair. A cancelled request
// still consumes its own response, so the next caller cannot get stale audio.
export function worker(exe,args,env,limit){
    let child,awaiting,tail=Promise.resolve(),buf,backoff=0;
    function stop(err=Error('Speech worker stopped')){
        const p=child;
        child=null;
        p?.kill();
        awaiting?.reject(err);
        awaiting=null;
        buf=null;
    }
    function receive(b){
        buf=Buffer.concat([buf,b]);
        if(buf.length<4)return;
        const n=buf.readUInt32LE(0);
        if(!awaiting||n>limit||buf.length>4+n){stop(Error('Invalid speech response'));return;}
        if(buf.length===4+n){
            const reply=awaiting;
            awaiting=null;
            reply.resolve(buf.subarray(4));
            buf=Buffer.alloc(0);
        }
    }
    async function frame(input){
        let timer;
        try{
            return await new Promise((resolve,reject)=>{
                awaiting={resolve,reject};
                timer=setTimeout(()=>stop(Error('Speech worker timeout')),input?18000:60000);
                if(input){
                    const size=Buffer.alloc(4);size.writeUInt32LE(input.length);
                    child.stdin.write(Buffer.concat([size,input]));
                }
            });
        }finally{clearTimeout(timer);}
    }
    async function run(input,signal){
        signal?.throwIfAborted();
        if(backoff>Date.now())throw Error('Worker retry pending');
        try{
            if(!child){
                buf=Buffer.alloc(0);
                const cwd=import.meta.dirname;
                const p=child=spawn(path.resolve(cwd,exe),args,{cwd,env,windowsHide:true,shell:false});
                const failed=()=>{if(child===p)stop(Error('Speech worker disconnected'));};
                p.once('error',failed);p.once('close',failed);p.stdin.on('error',failed);
                p.stdout.on('data',b=>{if(child===p)receive(b);});
                p.stderr.on('data',b=>{if(b.includes('using CUDA0 backend'))console.log('CEM_GPU_READY CUDA0');});
                if((await frame(null)).length)throw Error('Missing worker handshake');
            }
            if(!input||signal?.aborted)return;
            return await frame(input);
        }catch(err){
            stop();backoff=Date.now()+30000;throw err;
        }
    }
    return {
        stop,
        request(input,signal){
            const task=tail.then(()=>run(input,signal));
            tail=task.catch(()=>{});
            return task.then(result=>{signal?.throwIfAborted();return result;});
        }
    };
}
