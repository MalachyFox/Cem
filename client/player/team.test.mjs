import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {sharedVoice,voiceTeam} from './team.mjs';
import {namesFor,voicePort} from '../options.mjs';
test('colocated and remote companion audio ports stay separate',()=>{
    const names=namesFor(4);
    assert.deepEqual(names,['Cem','Cem2','Cem3','Cem4']);
    const all=names.flatMap((_,i)=>[voicePort(i),voicePort(i,true)]);
    assert.equal(new Set(all).size,8);
    assert(!all.includes(45919)&&!all.includes(45917));
    for(const n of [0,5,1.5,'2'])assert.throws(()=>namesFor(n));
});
test('only a confirmed line reaches nearby companions and never returns to its speaker',()=>{
    const children=new Map(),settings=new Map(),players=[],opened=[],heard=[],looks=[];
    for(const name of namesFor(3)){
        const child=new EventEmitter();
        child.connected=true;
        child.send=m=>child.emit('message',m);
        children.set(name,child);
    }
    const team=voiceTeam(children,settings,options=>{
        opened.push(options);
        return {active:()=>true,speak:()=>true,close(){}};
    });
    for(const [name,child] of children)players.push(sharedVoice({
        roster(){},heard:(text,user)=>heard.push([name,user,text]),
        onPlayback:user=>looks.push([name,user])
    },()=>name!=='Cem3',child));
    assert(players[0].speak('Meet at the river','Cem2'));
    assert.deepEqual(heard,[]);
    opened[0].onPlayback('Cem2',2000,'Meet at the river');
    assert.deepEqual(heard,[['Cem2','Cem','Meet at the river']]);
    assert.deepEqual(looks,[['Cem','Cem2']]);
    for(const p of players)p.close();
    team.close();
    for(const child of children.values())assert.equal(child.listenerCount('message'),0);
});

test('each connection owns its movement state even during another player’s spawn',async()=>{
    const {initModes}=await import('../game/src/agent/modes.js');
    const setup=()=>{
        const agent={prompter:{getInitModes:()=>null},bot:{},actions:{waiting:true}};
        initModes(agent);
        return agent.bot.modes;
    };
    const a=setup(),b=setup();
    a.setOn('torch_placing',true);
    b.setOn('torch_placing',false);
    assert.equal(a.getJson().torch_placing,true);
    assert.equal(b.getJson().torch_placing,false);
    await a.update();await b.update();
});
