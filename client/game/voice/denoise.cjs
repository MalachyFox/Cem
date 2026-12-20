'use strict';
const {OfflineSpeechDenoiser}=require('sherpa-onnx-node');
const path=require('node:path');
const fs=require('node:fs');
const crypto=require('node:crypto');
const model=path.join(__dirname,'gtcrn_simple.onnx');
if(crypto.createHash('sha256').update(fs.readFileSync(model)).digest('hex')!=='e77603ac0c23dac3227dd2d7135b3a585cbee2679048aecfa886657d3ae1b534')throw Error('Denoiser model mismatch');
const filter=new OfflineSpeechDenoiser({model:{gtcrn:{model},numThreads:1,debug:0,provider:'cpu'}});
if(filter.sampleRate!==16000)throw Error('Unexpected sample rate');
function send(bytes){
    const n=Buffer.alloc(4);n.writeUInt32LE(bytes.length);
    process.stdout.write(Buffer.concat([n,bytes]));
}
function clean(input){
    const count=input.length/2;
    const samples=new Float32Array(Math.ceil(count/256)*256);
    for(let i=0;i<count;i++)samples[i]=input.readInt16LE(i*2)/32768;
    const out=filter.run({samples,sampleRate:16000}).samples;
    if(out.length<count)throw Error('Truncated result');
    const result=Buffer.alloc(input.length);
    for(let i=0;i<count;i++)result.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(out[i]*32768))),2*i);
    return result;
}
let incoming=Buffer.alloc(0);
process.stdin.on('data',chunk=>{
    incoming=Buffer.concat([incoming,chunk]);
    while(incoming.length>=4){
        const len=incoming.readUInt32LE(0);
        if(!len||len%2||len>448000)throw Error('Invalid PCM length');
        if(incoming.length<len+4)return;
        send(clean(incoming.subarray(4,len+4)));incoming=incoming.subarray(4+len);
    }
});
send(Buffer.alloc(0));
