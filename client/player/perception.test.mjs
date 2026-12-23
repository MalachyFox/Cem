import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {installPerception,freshAt,knownTerrain,perceived} from './perception.mjs';
import {survey} from './scripts.mjs';
import {drive} from './riding.mjs';
import {getVisibleBlocks} from './sight.mjs';
const require=createRequire(new URL('../game/package.json',import.meta.url));
const {Vec3}=require('vec3');
const registry=require('prismarine-registry')('1.21.9');
const Block=require('prismarine-block')(registry);
const ore=new Vec3(0,65,2);
function fixture(t,tmp,allow_xray,covered=true){
    const {dir,cleanup}=tmp;
    const bot=new EventEmitter();
    const cell=p=>registry.blocksByName[p.x===0&&p.y===65&&p.z===2?'diamond_ore':
        covered&&p.z===3?(covered===true?'stone':covered):'air'].defaultState;
    Object.assign(bot,{
        registry,health:20,game:{dimension:'overworld',minY:-64,height:384},
        entity:{position:new Vec3(.5,64,5.5),eyeHeight:1.62,pitch:0,yaw:0},
        world:{getColumn:(cx,cz)=>({getBlockStateId:p=>cell(p.offset(cx*16,0,cz*16))})},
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

test('clear sight behind the player works through glass and over a bottom slab, even after turning away',t=>{
    for(const cover of ['glass','oak_slab']){
        const {view,bot,vision}=fixture(t,temp(t),false,cover);
        bot.entity.yaw=Math.PI;
        bot.world.raycast=()=>null;
        assert.equal(view.blockAt(ore)?.observation,'visible');
        assert.equal(getVisibleBlocks(bot,'diamond_ore',6)[0]?.name,'diamond_ore');
        if(cover==='oak_slab'){
            // Put the eye half a block from the slab so every ray to
            // the ore meets its solid lower half before rising above it.
            bot.entity.position.z=4.5;
            bot.entity.eyeHeight=1.08;
            vision.invalidate();
            assert.equal(freshAt(view,ore),null);
            assert.equal(view.blockAt(ore)?.observation,'remembered');
        }
    }
});

test('a boat checks the real hull volume independently of the survey and stops on collision or unloaded terrain',async t=>{
    const {bot,view}=fixture(t,temp(t),false);
    const boat=bot.vehicle={id:42,name:'oak_boat',width:1.375,height:.5625,position:new Vec3(.5,64.56,5.5),yaw:0,passengers:[bot.entity]};
    bot._client=Object.assign(new EventEmitter(),{write(){}});
    let mode='clear';
    bot.blockAt=p=>{
        const type=p.y<65?'water':'air';
        if(mode==='blocked'&&p.y>=65)return Block.fromStateId(registry.blocksByName.stone.defaultState,0);
        if(mode==='unloaded'&&p.y>=65)return null;
        return Block.fromStateId(registry.blocksByName[type].defaultState,0);
    };
    // No column is available for a visual observation. Motion uses the loaded
    // collision data without injecting its results into the visible block map.
    bot.world.getColumn=()=>null;
    const corner=boat.position.offset(0,1,0);
    assert.equal(view.blockAt(corner),null);
    assert.equal((await drive(view,['forward'],2)).applied,2);
    assert.equal(view.blockAt(corner),null);
    for(mode of ['blocked','unloaded']){
        const result=await drive(view,['forward'],2);
        assert.equal(result.applied,0);
        assert.equal(result.reason,'obstacle');
    }
});
