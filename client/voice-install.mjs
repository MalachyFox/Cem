import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {download,checksum} from './download.mjs';
const speech='https://github.com/k2-fsa/sherpa-onnx/releases/download/';
const bin='https://github.com/ggml-org/whisper.cpp/releases/download/b5907/';
const weights='https://huggingface.co/ggerganov/whisper.cpp/resolve/main/';
export const assets=[
    ['silero_vad.onnx',speech+'asr-models/silero_vad.onnx','9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6'],
    ['gtcrn_simple.onnx',speech+'speech-enhancement-models/gtcrn_simple.onnx','e77603ac0c23dac3227dd2d7135b3a585cbee2679048aecfa886657d3ae1b534'],
    ['kokoro.tar.bz2',speech+'tts-models/kokoro-multi-lang-v1_0.tar.bz2','60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4'],
    ['whisper.zip',bin+'whisper-bin-x64.zip','ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b','whisper'],
    ['ggml-base.en.bin',weights+'ggml-base.en.bin','a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002','whisper'],
    ['whisper-cuda.zip',bin+'whisper-bin-win-cuda-12.4.0-x64.zip','34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039','gpu'],
    ['ggml-large-v3-turbo.bin',weights+'ggml-large-v3-turbo.bin','1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69','gpu']
];
const base=path.join(import.meta.dirname,'game','voice');
function run(exe,args){
    const p=spawnSync(exe,args,{cwd:base,stdio:'inherit',windowsHide:true});
    if(p.status!==0)throw Error('Cannot run '+path.basename(exe)+'. '+(p.error?.message||'Check the error above.'));
}
export async function installVoice(mode,cache){
    if(mode==='off')return;
    if(!['cpu','cuda'].includes(mode))throw Error('Unknown speech module.');
    for(const [file,url,hash,sub=''] of assets){
        if(sub==='gpu'&&mode!=='cuda')continue;
        const dest=path.join(base,sub);
        fs.mkdirSync(dest,{recursive:true});
        const archive=file.endsWith('.zip')||file.endsWith('.bz2');
        const out=path.join(dest,file);
        const local=cache&&path.resolve(cache,file);
        if(local&&fs.existsSync(local)&&await checksum(local,hash)){
            if(!archive)fs.copyFileSync(local,out);
        }else await download({url,hash},out);
        if(archive){
            const src=local&&fs.existsSync(local)&&await checksum(local,hash)?local:out;
            run('tar.exe',['-xf',src,'-C',dest,...(sub?['--strip-components','1']:[])]);
            if(src===out)fs.unlinkSync(src);
        }
    }
    const win=process.env.SystemRoot;
    const compiler=path.join(win,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
    const gac=path.join(win,'Microsoft.NET','assembly','GAC_MSIL','System.Speech');
    const speech=path.join(gac,fs.readdirSync(gac).find(s=>s.startsWith('v4.0_')),'System.Speech.dll');
    run(compiler,['/nologo','/platform:x64','/r:'+speech,'/out:Speak.exe',path.resolve(base,'src','Speak.cs')]);
    if(mode==='cuda')run(compiler,['/nologo','/platform:x64','/out:'+path.resolve(base,'gpu','Listen.exe'),path.resolve(base,'src','Listen.cs')]);
    console.log('Testing local speech with a generated sentence...');
    const {render,transcribe,cooldown}=await import('./game/voice/audio.mjs');
    try{
        const signal=new AbortController().signal;
        const audio=await render('Cem, would you like to build a house near the river?',signal);
        const text=await transcribe(audio,signal);
        if(!text||!/house|river/i.test(text))throw Error('Local voice test failed. Run setup again or select text only.');
        console.log('Local speech test passed.');
    }finally{cooldown();}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
    process.env.CEM_SPEECH=process.argv[2];
    await installVoice(process.argv[2],process.argv[3]);
}
