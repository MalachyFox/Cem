import {spawn} from 'node:child_process';
import path from 'node:path';
import {worker} from './worker.mjs';
import {hasSpeech,speechWindow,sustained} from './speech-gate.mjs';
import preferences from './preferences.json' with {type:'json'};
const playerName='Cem';

const base=import.meta.dirname;
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^CEM_|TOKEN|API_KEY|^CODEX_|^OPENAI_/i.test(k)));
const cuda=process.env.CEM_SPEECH==='cuda';
const stt=worker('gpu/Listen.exe',[playerName],env,32000);
const noise=worker(process.execPath,['denoise.cjs'],env,448000);
const suppression=['balanced','strong'].includes(preferences.noiseSuppression)?preferences.noiseSuppression:false;
export async function enhance(wav,signal,mode='balanced'){
    const raw=wav.subarray(44);
    const reduced=await noise.request(raw,signal);
    if(reduced?.length!==raw.length)throw Error('Unexpected enhancement length');
    // Preserve quiet consonants and names when the microphone has already
    // been filtered by the game client. Strong mode uses the model alone.
    if(mode==='balanced')for(let i=0;i<raw.length;i+=2){
        reduced.writeInt16LE(Math.round(.8*reduced.readInt16LE(i)+.2*raw.readInt16LE(i)),i);
    }
    return Buffer.concat([wav.subarray(0,44),reduced]);
}
const tts=worker(process.execPath,['kokoro.cjs','--worker'],env,2400000);
const warm=preferences.keepModelsWarm===true;
export async function warmup(){
    if(suppression)void noise.request().catch(()=>console.warn('Voice enhancement unavailable'));
    // Load the local detector before a real utterance arrives.
    try{hasSpeech(Buffer.alloc(44+32000));}catch(e){console.warn('Speech detector unavailable:',e.message);}
    if(!warm)return;
    const results=await Promise.allSettled([cuda?stt.request():Promise.resolve(),tts.request()]);
    if(results.every(r=>r.status==='fulfilled'))console.log('CEM_VOICE_WARM');
    else console.warn('Voice warmup incomplete. Using on-demand fallback.');
}
export function cooldown(){stt.stop();tts.stop();noise.stop();}
function pipe(exe,args,input,limit,signal){
    return new Promise((resolve,reject)=>{
        const p=spawn(path.resolve(base,exe),args,{cwd:base,env,signal,windowsHide:true,shell:false,timeout:exe.startsWith('gpu/')?55000:22000});
        const chunks=[];
        let size=0;
        p.on('error',reject);
        p.stdout.on('data',b=>{
            size+=b.length;
            if(size>limit)p.kill();
            else chunks.push(b);
        });
        let gpu=false;
        p.stderr.on('data',b=>{if(b.toString().includes('using CUDA0 backend'))gpu=true;});
        p.stdin.on('error',()=>{});
        p.stdin.end(input);
        p.on('close',code=>{
            if(code!==0 || size>limit) reject(Error(path.basename(exe)+' exited '+code));
            else {
                if(exe.startsWith('gpu/')&&gpu)console.log('CEM_STT_CUDA');
                resolve(Buffer.concat(chunks));
            }
        });
    });
}
export async function render(text,signal){
    const start=Date.now();
    let pcm;
    try{
        if(warm)try{pcm=await tts.request(Buffer.from(text.slice(0,230)),signal);}
        catch(e){if(signal?.aborted)throw e;console.warn('Kokoro worker:',e.message);}
        pcm??=await pipe(process.execPath,['kokoro.cjs'],text.slice(0,230),2400000,signal);
        console.log('CEM_TTS_KOKORO ms='+ (Date.now()-start));
    }catch(e){
        if(signal?.aborted)throw e;
        console.warn('Kokoro failed, using Windows speech.',e.message);
        pcm=await pipe('Speak.exe',[],text.slice(0,240),2400000,signal);
    }
    if(!pcm.length)throw Error('Empty Windows speech');
    return Buffer.concat([pcm,Buffer.alloc((1920-pcm.length%1920)%1920)]);
}
export function wave(pcm){
    // 48 kHz mono signed PCM to 16 kHz, with quiet start and end padding.
    const n=Math.floor(pcm.length/6);
    const out=Buffer.alloc(44+2*Math.max(16000,n+8000));
    out.write('RIFF');out.writeUInt32LE(out.length-8,4);out.write('WAVEfmt ',8);
    out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(1,22);
    out.writeUInt32LE(16000,24);out.writeUInt32LE(32000,28);out.writeUInt16LE(2,32);
    out.writeUInt16LE(16,34);out.write('data',36);out.writeUInt32LE(out.length-44,40);
    let peak=1;
    const samples=new Int16Array(n);
    for(let i=0;i<n;i++){
        const j=i*6;
        samples[i]=Math.round((pcm.readInt16LE(j)+pcm.readInt16LE(j+2)+pcm.readInt16LE(j+4))/3);
        peak=Math.max(peak,Math.abs(samples[i]));
    }
    const gain=Math.min(6,29000/peak);
    for(let i=0;i<n;i++)out.writeInt16LE(Math.round(samples[i]*gain),44+6400+i*2);
    return out;
}
export async function transcribe(pcm,signal,filter=suppression){
    const start=Date.now();
    if(!sustained(pcm))return null;
    let input=wave(pcm);
    // Decide on the original waveform. The denoiser can turn transients
    // into speech-like tones, especially when the input is keyboard taps.
    input=speechWindow(input);
    if(!input)return null;
    if(filter){
        try{input=await enhance(input,signal,filter===true?'balanced':filter);}
        catch(e){if(signal?.aborted)throw e;console.warn('Using original voice audio:',e.message);}
    }
    const args=['--prompt',playerName+'.','-f','-','-l','en','-nt','-otxt','-of','-','-t','4'];
    const cpu=()=>pipe('whisper/whisper-cli.exe',['-m',path.join(base,'whisper/ggml-base.en.bin'),'-ng',...args],input,32000,signal);
    if(!cuda)return cleanText(await cpu());
    let out;
    try{
        if(warm)try{
            out=await stt.request(input.subarray(44),signal);
            console.log('CEM_STT_WARM ms='+ (Date.now()-start));
        }catch(e){if(signal?.aborted)throw e;console.warn('Whisper worker:',e.message);}
        out??=await pipe('gpu/whisper-cli.exe',['-m',path.join(base,'gpu/ggml-large-v3-turbo.bin'),...args],input,32000,signal);
    }catch(e){
        if(signal?.aborted)throw e;
        console.warn('CUDA recognition failed, using CPU Whisper.',e.message);
        out=await cpu();
    }
    return cleanText(out);
}
function cleanText(out){
    const t=out.toString('utf8').replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[\x00-\x1f\x7f§]/g,' ').replace(/\s+/g,' ').trim().slice(0,200);
    if(!/[\p{L}\p{N}]/u.test(t)||/^[!/]/.test(t))return '';
    return t;
}
