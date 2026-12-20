import test from 'node:test';
import assert from 'node:assert/strict';
import {render,cooldown} from '../game/voice/audio.mjs';
import {wave} from '../game/voice/audio.mjs';
import {speechWindow,sustained} from '../game/voice/speech-gate.mjs';

test('silence and isolated tap patterns are rejected before Whisper',()=>{
    const silent=Buffer.alloc(96000);
    assert.equal(sustained(silent),false);
    assert.equal(speechWindow(wave(silent)),null);
    for(const level of [900,5000,12500])for(const gap of [4800,7077,11040])
    for(const decay of [32,80,240])for(const vary of [false,true]){
        let seed=42;
        const sample=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
        const pcm=Buffer.alloc(2*96000);
        for(let t=3500;t<pcm.length/2-1200;t+=Math.round(gap*(vary?0.6+sample()*0.8:1))){
            for(let i=0;i<decay*4;i++){
                const x=vary?2*sample()-1:Math.sin(i*0.44);
                pcm.writeInt16LE(Math.round(level*Math.exp(-i/decay)*x),(t+i)*2);
            }
        }
        assert.ok(!sustained(pcm)||!speechWindow(wave(pcm)));
    }
});

test('speech inside long quiet stretches reaches the recogniser as a trimmed valid wave',async(t)=>{
    t.after(cooldown);
    const wav=await render('Cem, can you hear me?',new AbortController().signal);
    const silence=Buffer.alloc(96000*3);
    const pcm=Buffer.concat([silence,wav,silence]);
    assert.equal(sustained(pcm),true);
    const out=speechWindow(wave(pcm));
    assert.ok(out&&out.length>=32044&&out.length<32000*4);
    assert.equal(out.readUInt32LE(40),out.length-44);
    assert.equal(out.readUInt32LE(4),out.length-8);
});
