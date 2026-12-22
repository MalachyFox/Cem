import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {installPerception,freshAt,knownTerrain,perceived} from './perception.mjs';
import {survey} from './scripts.mjs';
const require=createRequire(new URL('../game/package.json',import.meta.url));
const {Vec3}=require('vec3');
const registry=require('prismarine-registry')('1.21.9');
const Block=require('prismarine-block')(registry);
const ore=new Vec3(0,65,2);
function fixture(t,tmp,allow_xray,covered=true){
    const {dir,cleanup}=tmp;
    const bot=new EventEmitter();
    const cell=p=>registry.blocksByName[p.x===0&&p.y===65&&p.z===2?'diamond_ore':
        covered&&p.z===3?'stone':'air'].defaultState;
    Object.assign(bot,{
        registry,health:20,game:{dimension:'overworld',minY:-64,height:384},
        entity:{position:new Vec3(.5,64,5.5),eyeHeight:1.62,pitch:0,yaw:0},
        world:{getColumn:()=>({getBlockStateId:cell})},
        blockAt:p=>Object.assign(Block.fromStateId(cell(p),0),{position:p}),
        findBlocks:()=>[ore],inventory:{items:()=>[]}
    });
    const vision=installPerception(bot,dir,{auto:false,allow_xray});
    cleanup.push(()=>vision.close());
    return {bot,vision,view:perceived(bot),cover(){covered=true;vision.invalidate();}};
}
function temp(t){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cem-perception-'));
    const cleanup=[];
    t.after(()=>{
        try{for(const close of cleanup)close();}
        finally{fs.rmSync(dir,{recursive:true,force:true});}
    });
    return {dir,cleanup};
}
test('a hidden block is unknown by default and only reported by opted-in scans',async t=>{
    for(const allow of [undefined,true]){
        const {view,bot}=fixture(t,temp(t),allow);
        assert.equal(view.blockAt(ore)?.observation,allow?'scan':undefined);
        assert.equal(view.findBlocks({matching:registry.blocksByName.diamond_ore.id}).length,allow?1:0);
        const scan=await survey(bot,'return world.scanBlocks(bot,0,65,2,0,65,2)',null);
        assert.equal(scan.includes('diamond_ore'),!!allow);
        assert.equal(knownTerrain(view,4).rows[1][4]?.[1],allow?'diamond_ore':undefined);
        assert.equal(freshAt(view,ore),null);
    }
});
test('remembered blocks survive cover and reconnect without becoming fresh targets',t=>{
    const dir=temp(t);
    const {view,cover,vision}=fixture(t,dir,false,false);
    assert.equal(view.blockAt(ore).observation,'visible');
    cover();
    assert.equal(view.blockAt(ore).observation,'remembered');
    vision.flush();
    const next=fixture(t,dir,false);
    assert.equal(next.view.blockAt(ore).name,'diamond_ore');
    assert.equal(freshAt(next.bot,ore),null);
    next.bot.game.dimension='the_nether';
    assert.equal(next.view.blockAt(ore),null);
});
