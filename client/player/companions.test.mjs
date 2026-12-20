import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {roster} from './companions.mjs';
import {readFields} from './observations.mjs';
import {gameTools} from './tools.mjs';
import {journal} from '../game/src/models/journal.js';

function fixture(){
    let now=100;
    const bot={username:'Cem',game:{dimension:'overworld'},entity:{position:{x:0,y:65,z:0}},
        players:{Cem:{},Alice:{},Robin:{}}};
    const team=bot.playerLocations=roster(bot,()=>now);
    return {bot,team,tick:ms=>{now+=ms;}};
}
test('live positions are queried, stale or cross-dimension targets are unavailable',()=>{
    const {bot,team,tick}=fixture();
    team.receive('Alice minecraft:overworld 440 65 0\nRobin minecraft:the_nether -15 50 0\n');
    const all=readFields(bot,['players']).players;
    assert.deepEqual(all.map(p=>p.name),['Alice','Robin']);
    assert.equal(all[0].distance,440);assert.equal(all[1].dimension,'the_nether');
    assert.equal(all[1].distance,null);
    assert.equal(team.position('Alice').x,440);assert.equal(team.position('Robin'),null);
    delete bot.players.Alice;assert.equal(team.position('Alice'),null);
    tick(4000);assert.equal(team.players()[0].position,null);
});
test('movement reports audibility changes only, without a chosen companion, time limit or route',()=>{
    const {bot,team,tick}=fixture();
    bot.players.Alice.entity={position:{x:38,y:65,z:0}};
    bot.players.Robin.entity={position:{x:8,y:65,z:0}};
    assert.equal(team.changes().length,2);
    bot.players.Robin.entity.position.x=21;tick(80000);
    assert.deepEqual(team.changes(),[]);
    bot.players.Robin.entity.position.x=30;
    assert.deepEqual(team.changes(),[{presence:'Robin',status:'out of voice range'}]);
    bot.players.Alice.entity.position.x=4;
    assert.equal(team.position('Robin').x,30);
    tick(3600000);assert.deepEqual(team.changes(),[{presence:'Alice',status:'in voice range'}]);
    delete bot.players.Robin;
    assert.deepEqual(team.changes(),[{presence:'Robin',status:'left'}]);
    assert.equal(team.position('Robin'),null);
    assert.equal(team.choose,undefined);assert.equal(team.tick,undefined);
});
test('optional memory lookup does not require a category or replay journal entries every turn',async()=>{
    const {bot}=fixture();
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cem-notes-'));
    const book=journal(dir);
    const tools=gameTools(bot,()=>null,{},()=>{},null,undefined,q=>book.recall({message:q}));
    try{
        const turn={id:'1',abort:new AbortController()};
        assert.equal(book.record({key:'Home',fact:'Tall birch trees near a lake.'}),true);
        assert.equal(book.record({key:'__proto__',fact:'no'}),false);
        assert.equal(book.record({key:'oops',fact:'password=example'}),false);
        assert.deepEqual((await tools.call('recall',{query:'birch'},turn)).data,{home:'Tall birch trees near a lake.'});
        assert.equal(book.record({key:'Home',fact:'<forget>'}),true);
        assert.deepEqual(journal(dir).recall({}),{});
        assert.ok(!tools.specs.some(s=>s.name==='company'));
        assert.ok(tools.specs.some(s=>s.name==='approach'));
        assert.ok(tools.specs.find(s=>s.name==='say').inputSchema.properties.channel);
    }finally{tools.close();fs.unlinkSync(path.join(dir,'journal.json'));fs.rmdirSync(dir);}
});
