import {absorb,sightRevision} from './perception.mjs';
import {Worker} from 'node:worker_threads';
import {setImmediate as yieldTick} from 'node:timers/promises';

// Sample columns without moving the character or touching the user's display.
// One immutable frame with an explicit camera pose. Mesh work is off-thread.
export function camera(bot){
    let pending,worker,closed=false;
    const close=()=>{closed=true;worker?.terminate();};
    async function capture(){
        const entity=bot.entity,position=entity.position.clone(),at=Date.now(),dimension=bot.game.dimension;
        const {yaw,pitch}=entity,eye=position.offset(0,entity.eyeHeight||1.62,0);
        const revision=sightRevision(bot);
        const r=40,h=28,w=2*r+1,depth=2*h+1;
        const base=eye.floored().offset(-r,-h,-r);
        const ids=new Uint16Array(w*w*depth);
        const palette=['air','unknown'],lookup=new Map();
        const actors=Object.values(bot.entities).filter(e=>e!==entity&&e.position?.distanceTo(eye)<r&&['player','mob','animal','hostile','passive'].includes(e.type))
            .slice(0,48).map(e=>({name:e.username||e.name,position:e.position.minus(base),height:e.height||1.8,width:e.width||0.6}));
        const p=position.clone();
        for(let z=0;z<w;z++){
            for(let x=0;x<w;x++){
                const ax=base.x+x,az=base.z+z;
                const chunk=bot.world.getColumn(ax>>4,az>>4);
                p.x=ax&15;p.z=az&15;
                for(let y=0;y<depth;y++){
                    p.y=base.y+y;
                    const i=(y*w+z)*w+x;
                    if(!chunk){ids[i]=1;continue;}
                    if(p.y<bot.game.minY||p.y>=bot.game.minY+bot.game.height)continue;
                    const state=chunk.getBlockStateId(p);
                    if(!state)continue;
                    let index=lookup.get(state);
                    if(index===undefined){
                        const b=bot.registry.blocksByStateId[state];
                        if(!b){index=1;}
                        else if(/^(air|cave_air|void_air|light|barrier|structure_void)$/.test(b.name))index=0;
                        else{
                            const block=chunk.getBlock(p);
                            const shapes=block.shapes?.map(box=>box.map(n=>Math.min(1,Math.max(0,n))));
                            index=palette.push({state,name:b.name,shapes,solid:b.boundingBox==='block'})-1;
                        }
                        lookup.set(state,index);
                    }
                    ids[i]=index;
                }
            }
            if(z%5===0)await yieldTick();
            if(closed||bot.game.dimension!==dimension)throw Error('Camera moved between worlds');
        }
        const frame={ids,w,depth,palette,actors,eye:eye.minus(base),yaw,pitch,daylight:bot.time?.isDay!==false};
        const result=await new Promise((resolve,reject)=>{
            const renderer=worker=new Worker(new URL('./render.mjs',import.meta.url),{workerData:frame,transferList:[ids.buffer],env:{},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:96}});
            const timer=setTimeout(()=>renderer.terminate(),6000);
            renderer.once('message',resolve);renderer.once('error',reject);
            renderer.once('exit',()=>{clearTimeout(timer);reject(Error('Camera stopped'));});
        });
        console.log('CEM_POV',Date.now()-at+'ms',result.visible.length,'visible entities');
        absorb(bot,{indices:result.indices,base,w,depth,dimension,at,palette,revision});
        const hit=result.centerHit;
        if(hit){hit.x+=base.x;hit.y+=base.y;hit.z+=base.z;}
        return {png:Buffer.from(result.png),data:{capturedAt:at,position,dimension,yaw,pitch,visible:result.visible,
            centerRay:hit,visibleSurfaces:result.surfaces,
            description:'First-person reconstruction from loaded blocks, radius 40. Numbered markers are visible entities. Approximate light, foliage and shape. Check exact facts with read_world or survey.'}};
    }
    return {look(){return pending??=capture().finally(()=>pending=null);},close};
}
