const {OfflineTts}=require('sherpa-onnx-node');
const fs=require('node:fs');
const {spokenPhrases}=require('./names.cjs');
const single=process.argv[2]!=='--worker';
// English speaker IDs in this installed model's speaker_names metadata.
const names='alloy aoede bella heart jessica kore nicole nova river sarah sky adam echo eric fenrir liam michael onyx puck santa alice emma isabella lily daniel fable george lewis'.split(' ');
let selected=26;
function currentVoice(){
    try{
        const prefs=JSON.parse(fs.readFileSync(__dirname+'/preferences.json','utf8'));
        const id=names.indexOf(String(prefs.voice).trim().toLowerCase());
        if(id>=0)selected=id;
    }catch{} // Keep the current voice while preferences are being edited.
    return selected;
}
process.chdir(__dirname+'/kokoro-multi-lang-v1_0');
const tts=new OfflineTts({model:{kokoro:{
    model:'model.onnx',voices:'voices.bin',tokens:'tokens.txt',
    lexicon:'lexicon-gb-en.txt'
},numThreads:4,provider:'cpu',debug:false},maxNumSentences:1});
async function synthesize(input){
const text=input.trim().slice(0,230).replace(/_/g,' ');
if(!text)throw Error('Empty text');
const sid=currentVoice();
const phrases=await spokenPhrases(text,sid<20?'en-us':'en-gb');
const phonemeCodepoints=phrases.map(p=>Array.from(p.trim().replace(/əʊ|oʊ/g,'O')
    .replace(/eɪ/g,'A').replace(/aɪ/g,'I').replace(/aʊ/g,'W').replace(/ɔɪ/g,'Y')
    .replace(/tʃ/g,'ʧ').replace(/dʒ/g,'ʤ').replace(/ɹ̩/g,'əɹ').replace(/ɬ/g,'l'),
    c=>c.codePointAt(0))).filter(s=>s.length);
if(!phonemeCodepoints.length)throw Error('Empty phonemes');
const {samples,sampleRate}=tts.generate({text,generationConfig:{sid,speed:1.03,phonemeCodepoints}});
if(sampleRate!==24000||samples.length<2400||samples.length>590000)throw Error('Invalid Kokoro output');
const pcm=Buffer.alloc(samples.length*4);
const scale=x=>Math.round(31500*Math.max(-1,Math.min(1,x)));
for(let i=0;i<samples.length;i++){
    pcm.writeInt16LE(scale(samples[i]),i*4);
    pcm.writeInt16LE(scale((samples[i]+(samples[i+1]??0))/2),i*4+2);
}
return pcm;
}
async function main(){
    if(single){process.stdout.write(await synthesize(fs.readFileSync(0,'utf8')));return;}
    await synthesize('Hello.');
    process.stdout.write(Buffer.alloc(4));
    let buf=Buffer.alloc(0);
    for await(const chunk of process.stdin){
        buf=Buffer.concat([buf,chunk]);
        while(buf.length>=4){
            const n=buf.readUInt32LE(0);
            if(n<1||n>1024)throw Error('Invalid frame size');
            if(buf.length<4+n)break;
            const pcm=await synthesize(buf.toString('utf8',4,4+n));
            buf=buf.subarray(4+n);
            const header=Buffer.alloc(4);header.writeUInt32LE(pcm.length);
            process.stdout.write(Buffer.concat([header,pcm]));
        }
    }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
