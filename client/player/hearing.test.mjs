import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {hearing} from './hearing.mjs';
import registry from '../game/node_modules/prismarine-registry/lib/index.js';

test('a nearby fuse goes straight to the urgent queue, without a duplicate ambient report',()=>{
    let now=0;
    const alarms=[],client=new EventEmitter(),bot=Object.assign(new EventEmitter(),{
        _client:client,entity:{position:{x:0,y:60,z:0}},registry:registry('1.21.9')
    });
    const h=hearing(bot,{now:()=>now,alarm:e=>alarms.push(e)});
    for(let i=0;i<2;i++)client.emit('sound_effect',{x:24,y:480,z:0,sound:{soundId:428},volume:1});
    assert.equal(alarms.length,1);assert.equal(alarms[0].danger,'entity.creeper.primed');
    now=8000;h.tick();assert.equal(h.take(),undefined);h.close();
});

test('sound windows deduplicate, locate both packet formats, expire, and reset',()=>{
    let now=0,active=true;
    const client=new EventEmitter(),bot=Object.assign(new EventEmitter(),{
        _client:client,entity:{id:1,position:{x:1,y:60,z:3}},
        entities:{2:{position:{x:1,y:65,z:-2}}},registry:registry('1.21.9')
    });
    const h=hearing(bot,{now:()=>now,enabled:()=>active});
    const sound={soundId:428};
    const placed=(x,name='entity.zombie.ambient',soundCategory='hostile')=>
        client.emit('sound_effect',{x:x*8,y:480,z:24,sound:{data:{soundName:'minecraft:'+name}},volume:1,soundCategory});
    const advance=()=>{now+=8000;h.tick();};
    placed(6);placed(6);placed(50);placed(1,'block.grass.step');placed(5,'music.game','music');
    client.emit('entity_sound_effect',{entityId:2,sound,volume:1,soundCategory:'hostile'});
    client.emit('entity_sound_effect',{entityId:4,sound,volume:1,soundCategory:'hostile'});
    assert.equal(h.pending(),false);
    advance();
    assert.deepEqual(h.take(),[
        {sound:'entity.creeper.primed',count:1,where:'N above',blocks:7,secondsAgo:8},
        {sound:'entity.zombie.ambient',count:2,where:'E',blocks:5,secondsAgo:8}
    ]);
    assert.equal(h.take(),undefined);
    placed(-3,'block.grass.step','player');advance();assert.equal(h.take()[0].where,'W');
    placed(-3,'block.grass.step','player');advance();assert.equal(h.pending(),false);
    placed(2);advance();bot.emit('respawn');assert.equal(h.pending(),false);
    active=false;placed(2);advance();active=true;advance();assert.equal(h.pending(),false);
    placed(2);advance();now+=24000;assert.equal(h.take(),undefined);
    client.emit('explosion',{sound:{data:{soundName:'entity.generic.explode'}},center:{x:1,y:56,z:3}});
    advance();assert.equal(h.take()[0].where,'here below');
    h.close();assert.equal(client.listenerCount('sound_effect'),0);assert.equal(bot.listenerCount('respawn'),0);
});
