import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';

const require=createRequire(new URL('../game/package.json',import.meta.url));
const {createSerializer,createDeserializer}=require('minecraft-protocol');
const inject=require('mineflayer/lib/plugins/entities');
const {Physics,PlayerState}=require('prismarine-physics');

function fixture(version){
    const registry=require('prismarine-registry')(version);
    const client=Object.assign(new EventEmitter(),{username:'Cem'});
    const bot=Object.assign(new EventEmitter(),{version,registry,_client:client,
        supportFeature:key=>registry.supportFeature(key),inventory:{slots:[]}});
    inject(bot);
    client.emit('login',{entityId:160});
    const reader=createDeserializer({state:'play',isServer:false,version});
    const writer=createSerializer({state:'play',isServer:true,version});
    function receive(bytes){
        const {data}=reader.parsePacketBuffer(bytes);
        client.emit(data.name,data.params);
        return data.params.velocity;
    }
    const send=(name,params)=>receive(writer.createPacketBuffer({name,params}));
    return {bot,receive,send};
}

test('an actual dragon hit survives decoding and moves the player on the next tick',()=>{
    const {bot,receive}=fixture('1.21.10');
    const entity=bot.entity;
    entity.position.set(0,64,0);
    // Protocol 773, entity 160. This smaller impulse used to round to zero.
    const expected=receive(Buffer.from('63a00111be9693466d','hex'));
    assert.ok(expected.y>.27&&expected.y<.28);
    const world={getBlock:()=>null};
    const physics=Physics(bot.registry,world);
    const state=new PlayerState(bot,{forward:false,back:false,left:false,right:false,jump:false,sprint:false,sneak:false});
    physics.simulatePlayer(state,world).apply(bot);
    assert.ok(Math.abs(entity.position.x-expected.x)<1e-6,JSON.stringify({pos:entity.position,expected}));
    assert.ok(Math.abs(entity.position.y-64-expected.y)<1e-6);
    assert.ok(Math.abs(entity.position.z-expected.z)<1e-6);
});

for(const version of ['1.21.8','1.21.9','1.21.10','26.1']){
    test(version+' uses packet velocity units for both spawn and push, including zero',()=>{
        const {bot,send}=fixture(version);
        const legacy=version==='1.21.8';
        const velocity=legacy?{x:-3200,y:2400,z:1600}:{x:-.4,y:.3,z:.2};
        function check(entity){
            const {x,y,z}=entity.velocity;
            assert.ok(Math.abs(x+.4)<.0001&&Math.abs(y-.3)<.0001&&Math.abs(z-.2)<.0001);
        }
        send('spawn_entity',{entityId:7,objectUUID:'f79f11aa-c81c-4b6c-8a5b-795bab703393',
            type:bot.registry.entitiesByName.arrow.id,x:1,y:64,z:1,pitch:0,yaw:0,headPitch:0,objectData:0,velocity});
        check(bot.entities[7]);
        send('entity_velocity',{entityId:160,velocity});
        check(bot.entity);
        send('entity_velocity',{entityId:160,velocity:{x:0,y:0,z:0}});
        assert.equal(bot.entity.velocity.norm(),0);
    });
}
