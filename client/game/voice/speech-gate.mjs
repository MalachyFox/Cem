import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import preferences from './preferences.json' with {type:'json'};

const require=createRequire(import.meta.url);
const model=path.join(import.meta.dirname,'silero_vad.onnx');
let detector;
const frame=512;

// A few isolated spikes can trigger both a volume-activated mic and Silero.
// Check for even 40 ms of sustained sound at the original microphone level.
// Use 10 ms RMS windows. Cap the floor at the server's audible level so a
// loud impact beside a quiet word cannot set an excessively high threshold.
export function sustained(pcm){
    const energies=[];
    let peak=0;
    for(let i=0;i+960<=pcm.length;i+=960){
        let energy=0;
        for(let j=i;j<i+960;j+=2)energy+=pcm.readInt16LE(j)**2;
        peak=Math.max(peak,energy);
        energies.push(energy);
    }
    const floor=Math.min(peak/1000,480*100**2);
    let continuous=0;
    for(const energy of energies){
        continuous=energy>floor?continuous+1:0;
        if(continuous>=4)return true;
    }
    return false;
}

// Local acoustic segmentation, one player and one utterance at a time.
// Preserve speech, pauses between words and a short margin at both ends.
export function speechWindow(wav){
    if(preferences.speechDetection===false)return wav;
    if(!detector){
        if(!fs.existsSync(model))throw Error('Missing local speech detector');
        const {Vad}=require('sherpa-onnx-node');
        const threshold=Math.max(.25,Math.min(.85,Number(preferences.speechThreshold)||.5));
        detector=new Vad({sileroVad:{model,threshold,windowSize:frame,minSilenceDuration:.16,
            minSpeechDuration:.14,maxSpeechDuration:14},sampleRate:16000,numThreads:1,provider:'cpu',debug:0},16);
        console.log('CEM_VAD_READY Silero');
    }
    detector.clear();
    detector.reset();
    const samples=new Float32Array(frame);
    for(let offset=44;offset<wav.length;offset+=frame*2){
        for(let i=0;i<frame;i++){
            const j=offset+i*2;
            samples[i]=j+1<wav.length?wav.readInt16LE(j)/32768:0;
        }
        detector.acceptWaveform(samples);
    }
    detector.flush();
    if(detector.isEmpty())return null;
    let first=Infinity,end=0;
    while(!detector.isEmpty()){
        const part=detector.front(false);
        first=Math.min(first,part.start);
        end=Math.max(end,part.start+part.samples.length);
        detector.pop();
    }
    if(!Number.isFinite(first+end)||end<=first)throw Error('Invalid VAD segment');
    const count=(wav.length-44)/2;
    const a=Math.max(0,first-3200),b=Math.min(count,end+3200);
    if(!a&&b===count)return wav;
    // The GPU worker expects at least one second. Pad short speech with zeros.
    const out=Buffer.alloc(44+2*Math.max(16000,b-a));
    wav.copy(out,0,0,44);
    wav.copy(out,44,44+a*2,44+b*2);
    out.writeUInt32LE(out.length-8,4);
    out.writeUInt32LE(out.length-44,40);
    return out;
}
export const hasSpeech=wav=>!!speechWindow(wav);
