import {inSight,visibleSearch} from './perception.mjs';
import {isHostile} from '../game/src/agent/library/mobs.js';
import {Vec3} from '../game/node_modules/vec3/wrapper.mjs';
const tan=Math.tan(35*Math.PI/180);
const origin=bot=>bot.entity.position.offset(0,bot.entity.eyeHeight??1.62,0);
const rounded=d=>Math.round(d*10)/10;

// Mineflayer's blockAtCursor treats a zero yaw or pitch as missing. Trace
// from eye height even when level, using the same angles as the POV.
export function getTarget(bot,distance=6){
    const {pitch:p,yaw:y}=bot.entity;
    if(!Number.isFinite(p)||!Number.isFinite(y)||distance<=0)return null;
    const eye=origin(bot);
    const dir=new Vec3(-Math.sin(y)*Math.cos(p),Math.sin(p),-Math.cos(y)*Math.cos(p));
    const b=bot.world.raycast(eye,dir,Math.min(distance,48));
    if(!b?.intersect||eye.distanceTo(b.intersect)>distance||!inSight(bot,b.position))return null;
    return {name:b.name,position:b.position,face:b.face,distance:rounded(eye.distanceTo(b.intersect))};
}
function inside(delta,yaw,pitch){
    const ahead=-Math.sin(yaw)*delta.x-Math.cos(yaw)*delta.z;
    const side=Math.cos(yaw)*delta.x-Math.sin(yaw)*delta.z;
    const up=Math.cos(pitch)*delta.y-Math.sin(pitch)*ahead;
    const depth=Math.cos(pitch)*ahead+Math.sin(pitch)*delta.y;
    return depth>0&&Math.abs(up)<=tan*depth&&Math.abs(side)<=tan*depth*16/9;
}
// A candidate in loaded chunks only counts after a ray actually hits it.
// Check the center and the centers of its observer-facing sides.
function visible(bot,eye,pos,distance){
    const {yaw,pitch}=bot.entity;
    const c=pos.offset(.5,.5,.5);
    const points=[c];
    for(const axis of ['x','y','z']){
        const diff=eye[axis]-c[axis];
        if(Math.abs(diff)<.5)continue;
        const v=c.clone();v[axis]+=Math.sign(diff)*.49;points.push(v);
    }
    for(const p of points){
        const d=p.minus(eye),r=d.norm();
        if(r<.001||r>distance+.9||!inside(d,yaw,pitch))continue;
        const b=bot.world.raycast(eye,d.scaled(1/r),r+.01);
        if(b?.intersect&&b.position.equals(pos)&&eye.distanceTo(b.intersect)<=distance)
            return {name:b.name,position:b.position,distance:rounded(eye.distanceTo(b.intersect)),face:b.face};
    }
}
export function getVisibleBlocks(bot,names,distance=16){
    if(!Array.isArray(names))names=[names];
    if(!names.length||names.length>12||!(distance>0&&distance<=24))throw Error('Choose 1 to 12 blocks and a view distance up to 24');
    const ids=names.map(name=>{
        const b=Object.hasOwn(bot.registry.blocksByName,name)&&bot.registry.blocksByName[name];
        if(!b||!b.id||b.name.endsWith('_air'))throw Error('Unknown or empty block: '+name);
        return b.id;
    });
    const eye=origin(bot),hits=[];
    const aim=getTarget(bot,distance);
    if(aim&&names.includes(aim.name))hits.push(aim);
    for(const p of visibleSearch(bot,{matching:ids,point:eye,maxDistance:distance+2,count:160})){
        if(aim?.position.equals(p))continue;
        const hit=visible(bot,eye,p,distance);
        if(hit)hits.push(hit);
        if(hits.length>=12)break;
    }
    return hits.sort((a,b)=>a.distance-b.distance);
}
export function sense(bot,{kind,targets,radius}){
    const r=radius;
    if(!Array.isArray(targets)||!targets.length||targets.length>12||!targets.every(t=>typeof t==='string'&&/^[a-z0-9_]{1,68}$/.test(t)))throw Error('Use exact registry names without minecraft:');
    if(!Number.isFinite(r)||r<1||r>24)throw Error('Radius is 1 to 24 blocks');
    if(kind==='visible_block')return getVisibleBlocks(bot,targets,r);
    if(kind==='crosshair'){
        if(targets.some(t=>!Object.hasOwn(bot.registry.blocksByName,t)))throw Error('Unknown block');
        const hit=getTarget(bot,r);
        return hit&&targets.includes(hit.name)?[hit]:[];
    }
    if(kind!=='entity_near')throw Error('Unknown watch kind');
    if(targets.some(t=>t!=='hostile'&&!Object.hasOwn(bot.registry.entitiesByName,t)))throw Error('Unknown entity type');
    const hits=[];
    for(const e of Object.values(bot.entities)){
        if(e===bot.entity||!e.position||e.isValid===false||!(targets.includes(e.name)||targets.includes('hostile')&&isHostile(e)))continue;
        const d=e.position.distanceTo(bot.entity.position);
        if(d<=r)hits.push({name:e.name,id:e.id,position:e.position.floored(),distance:rounded(d)});
    }
    return hits.sort((a,b)=>a.distance-b.distance).slice(0,12);
}
