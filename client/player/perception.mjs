import fs from 'node:fs';
import path from 'node:path';
import {Vec3} from '../game/node_modules/vec3/wrapper.mjs';
import createBlock from '../game/node_modules/prismarine-block/index.js';
const views=new WeakMap(),raws=new WeakMap();
const id=(x,y,z)=>x+','+y+','+z;
const range=40;
// The eyes can sweep the whole sphere without moving the first-person lens.
// Axis rays also catch a narrow straight tunnel or shaft.
const rays=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
for(let i=0;i<2560;i++){
 const y=(i+.5)/1280-1,r=Math.sqrt(1-y*y),theta=i*Math.PI*(3-Math.sqrt(5));
 rays.push([r*Math.cos(theta),y,r*Math.sin(theta)]);
}
const probes=[[.5,.5,.5]];
for(const a of [.05,.95])for(const b of [.05,.95])for(const c of [.05,.95])probes.push([a,b,c]);
// Intersection against the actual boxes of stairs, doors, slabs and fences.
// A full wall always terminates the ray, even with unknown collision data.
function intersects(shapes,x,y,z,dx,dy,dz){
 for(const [a,b,c,h,i,j] of shapes){
  let lo=0,hi=Infinity;
  if(dx===0){if(x<a||x>h)continue}
  else{lo=Math.max(lo,((dx>0?a:h)-x)/dx);hi=Math.min(hi,((dx>0?h:a)-x)/dx)}
  if(dy===0){if(y<b||y>i)continue}
  else{lo=Math.max(lo,((dy>0?b:i)-y)/dy);hi=Math.min(hi,((dy>0?i:b)-y)/dy)}
  if(dz===0){if(z<c||z>j)continue}
  else{lo=Math.max(lo,((dz>0?c:j)-z)/dz);hi=Math.min(hi,((dz>0?j:c)-z)/dz)}
  if(hi>=lo)return true;
 }
 return false;
}
// Internal use by movement simulation only. The script worker never receives this object.
export const physical=bot=>raws.get(bot)??bot;
export function perceived(bot){return views.get(bot)?.view??bot;}
// Callers of these two helpers also check the physical ray. Standalone
// sight sensors can still run on a game client without the memory adapter.
export function inSight(bot,pos){return views.get(bot)?.see(pos)??true;}
export function absorb(bot,frame){views.get(bot)?.absorb(frame);}
export function knownTerrain(bot,radius=6){
 if(views.has(bot))return views.get(bot).terrain(radius);
 if(!Number.isInteger(radius)||radius<1||radius>16)throw Error('Radius 1..16');
 const p=bot.entity.position.floored();
 return {x0:p.x-radius,z0:p.z-radius,rows:Array.from({length:2*radius+1},()=>Array(2*radius+1).fill(null))};
}
export function installPerception(bot,dir,{auto=true,allow_xray=false}={}){
 if(views.has(bot))return views.get(bot);
 const Block=createBlock(bot.registry);
 const file=path.join(dir,'sight.jsonl'),maps=new Map(),pending=new Map();
 const dictionary=d=>{if(!maps.has(d))maps.set(d,new Map());return maps.get(d)};
 if(fs.existsSync(file))for(const line of fs.readFileSync(file,'utf8').split('\n')){
  if(!line)continue;
  try{const [d,x,y,z,s,t]=JSON.parse(line),m=dictionary(d),key=id(x,y,z);if(s===null)m.delete(key);else m.set(key,{x,y,z,s,t})}catch{}
 }
 let dim,book,eye,last='',lastScan=0,found=new Map(),dirty=true;
 let revision=0;
 const cells=new Map(),shapeCache=new Map();
 function orient(){
  const pos=bot.entity?.position;
  if(!pos||bot.isSleeping||bot.health<=0||!Number.isFinite(bot.entity.yaw+bot.entity.pitch))return false;
  const e=pos.offset(0,bot.entity.eyeHeight??1.62,0);
  const st=[bot.game.dimension,e.x,e.y,e.z].join('/');
  if(st!==last||dirty){
   dirty=false;last=st;dim=bot.game.dimension;book=dictionary(dim);eye=e;
   cells.clear();found.clear();lastScan=0;
  }
  return true;
 }
 function update(x,y,z,s,t=Date.now()){
  const key=id(x,y,z),prev=book.get(key);
  if(prev?.t>t||prev?.s===s&&t-prev.t<10000)return;
  if(s==null&&!prev)return;
  if(s==null)book.delete(key);else book.set(key,{x,y,z,s,t});
  pending.set(dim+'/'+key,[dim,x,y,z,s,t]);
 }
 function state(x,y,z){
  const key=id(x,y,z);
  if(cells.has(key))return cells.get(key);
  if(y<bot.game.minY||y>=bot.game.minY+bot.game.height)return null;
  const chunk=bot.world.getColumn(x>>4,z>>4);
  if(!chunk)return null;
  const s=chunk.getBlockStateId(new Vec3(x&15,y,z&15)),b=bot.registry.blocksByStateId[s];
  if(!b)return null;
  const empty=/^(air|void_air|cave_air)$/.test(b.name);
  const pass=empty||/^(glass|glass_pane|tinted_glass|water|bubble_column|ice)$|_stained_glass(_pane)?$/.test(b.name)||
   (b.boundingBox==='empty'&&!/lava|powder_snow/.test(b.name));
  if(!pass&&!shapeCache.has(s)){
   const shapes=Block.fromStateId(s,0).shapes;
   const solid=!shapes?.length||shapes.some(([a,b,c,d,e,f])=>a<=0&&b<=0&&c<=0&&d>=1&&e>=1&&f>=1);
   shapeCache.set(s,solid?null:shapes);
  }
  const cell={x,y,z,s,empty,pass,shapes:pass?null:shapeCache.get(s)};
  cells.set(key,cell);
  // This is called only on cells intersected before or at the first obstruction.
  if(empty){if(book.has(key))update(x,y,z,null);}
  else update(x,y,z,s);
  found.set(key,cell);return cell;
 }
 // Voxel traversal terminates before querying any cell behind an opaque surface.
 function trace(dx,dy,dz,limit,target){
  const l=Math.hypot(dx,dy,dz);if(!l)return false;
  dx/=l;dy/=l;dz/=l;
  let x=Math.floor(eye.x),y=Math.floor(eye.y),z=Math.floor(eye.z);
  const sx=Math.sign(dx),sy=Math.sign(dy),sz=Math.sign(dz);
  const ax=Math.abs(1/dx),ay=Math.abs(1/dy),az=Math.abs(1/dz);
  let tx=dx?((dx>0?x+1:x)-eye.x)/dx:Infinity,ty=dy?((dy>0?y+1:y)-eye.y)/dy:Infinity,tz=dz?((dz>0?z+1:z)-eye.z)/dz:Infinity;
  for(let i=0;i<90;i++){
   const c=state(x,y,z);if(!c)return false;
   if(target&&x===target.x&&y===target.y&&z===target.z)return true;
   if(!c.pass&&(!c.shapes||intersects(c.shapes,eye.x-x,eye.y-y,eye.z-z,dx,dy,dz)))return false;
   if(Math.min(tx,ty,tz)>limit)return false;
   if(tx<=ty&&tx<=tz){x+=sx;tx+=ax;}else if(ty<=tz){y+=sy;ty+=ay;}else{z+=sz;tz+=az;}
  }
  return false;
 }
 function see(pos){
  if(!pos||!orient()||!Number.isFinite(pos.x+pos.y+pos.z))return false;
  const p=pos.floored();
  if(found.has(id(p.x,p.y,p.z)))return true;
  for(const [a,b,c] of probes){
   const x=p.x+a-eye.x,y=p.y+b-eye.y,z=p.z+c-eye.z;
   const r=Math.hypot(x,y,z);
   if(r<=range&&trace(x,y,z,r+.01,p))return true;
  }
  return false;
 }
 function scan(){
  if(!orient()||lastScan)return;
  lastScan=Date.now();
  for(const [x,y,z] of rays)trace(x,y,z,range);
 }
 function at(pos,only=false){
  if(!pos||!orient())return null;
  const p=pos.floored(),vis=see(p);
  // Scan permissions never grant physical interaction or update visual memory.
  if(allow_xray&&!only&&!vis){
   const live=bot.blockAt(p);
   if(live){live.observation='scan';live.seenAt=Date.now();return live;}
  }
  const o=vis?found.get(id(p.x,p.y,p.z)):only?null:book.get(id(p.x,p.y,p.z));
  if(!o)return null;
  const block=vis?bot.blockAt(p):Block.fromStateId(o.s,0);
  if(!block)return null;
  block.position=p;block.observation=vis?'visible':'remembered';
  block.seenAt=vis?Date.now():o.t;
  return block;
 }
 function find(opts={},only=false){
  if(!orient())return [];
  if(allow_xray&&!only)return bot.findBlocks(opts);
  scan();if(!book)return [];
  const {matching,maxDistance=16,count=1,point=bot.entity.position}=opts;
  const test=typeof matching==='function'?matching:null;
  const types=test?null:new Set(Array.isArray(matching)?matching:[matching]);
  const matches=[],keys=new Set();
  function check(o,visible){
   const {x,y,z,s}=o;
   const dist=(x-point.x)**2+(y-point.y)**2+(z-point.z)**2;
   if(dist>maxDistance*maxDistance)return;
   const def=bot.registry.blocksByStateId[s];if(!def||types&&!types.has(def.id))return;
   const key=id(x,y,z);if(keys.has(key))return;
   const p=new Vec3(x,y,z);
   if(test||!visible||typeof opts.useExtraInfo==='function'){
    const b=at(p,only);
    if(!b||(test?!test(b):!types.has(b.type))||typeof opts.useExtraInfo==='function'&&!opts.useExtraInfo(b))return;
   }
   keys.add(key);matches.push({p,dist});
  }
  for(const c of found.values())check(c,true);
  if(!only)for(const o of book.values())if(!found.has(id(o.x,o.y,o.z)))check(o,false);
  return matches.sort((a,b)=>a.dist-b.dist).slice(0,count).map(m=>m.p);
 }
 function absorb({indices,base,w,depth,dimension,at:when,palette,revision:rev}){
  if(!orient()||dimension!==dim||rev!==revision)return;
  for(const [i,p] of indices){
   const x=i%w+base.x,y=Math.floor(i/(w*w))+base.y,z=(Math.floor(i/w)%w)+base.z;
   const s=palette[p]?.state;
   if(s!=null)update(x,y,z,s,when);
  }
 }
 function terrain(radius=6){
  if(!Number.isInteger(radius)||radius<1||radius>16)throw Error('Radius 1..16');
  const p=bot.entity.position.floored(),x0=p.x-radius,z0=p.z-radius;
  const rows=Array.from({length:2*radius+1},()=>Array(2*radius+1).fill(null));
  if(!orient())return {x0,z0,rows};
  if(allow_xray){
   for(let z=0;z<rows.length;z++)for(let x=0;x<rows.length;x++){
    for(let y=Math.min(bot.game.minY+bot.game.height-1,p.y+9);y>=Math.max(bot.game.minY,p.y-14);y--){
     const b=bot.blockAt(new Vec3(x+x0,y,z+z0));
     if(b&&(b.boundingBox==='block'||['water','lava'].includes(b.name))){rows[z][x]=[y,b.name,'scan'];break;}
    }
   }
   return {x0,z0,rows};
  }
  scan();
  for(const [k,o] of book){
   const {x,y,z,s}=o,dx=x-x0,dz=z-z0;
   if(dx<0||dz<0||dx>2*radius||dz>2*radius||y>p.y+9||y<p.y-14)continue;
   const b=bot.registry.blocksByStateId[s];if(!b||(b.boundingBox!=='block'&&!['water','lava'].includes(b.name)))continue;
   const prior=rows[dz][dx];
   if(!prior||prior[0]<y)rows[dz][dx]=[y,b.name,found.has(k)?'visible':'remembered'];
  }
  return {x0,z0,rows};
 }
 const funcs={
  blockAt:atVisibleOrKnown,findBlocks:find,findBlock:o=>at(find({...o,count:1})[0]),
  blockAtCursor:(...args)=>{const b=bot.blockAtCursor(...args);return b&&see(b.position)?b:null;}
 };
 // Interaction targets are rechecked at the last moment. A remembered block
 // can guide travel but cannot be mined or opened through its covering.
 for(const key of ['dig','activateBlock','openContainer','openChest','openFurnace','placeBlock','openDispenser','openHopper']){
  if(typeof bot[key]!=='function')continue;
  funcs[key]=async (b,...args)=>{
   if(!b?.position||b.type===undefined||b.username||b.entityType!==undefined)return bot[key](b,...args);
   const now=at(b.position,true);
   if(!now||now.type!==b.type)throw Error('Face the target and check its visible surface before interacting.');
   return bot[key](now,...args);
  };
 }
 function atVisibleOrKnown(p){return at(p)}
 const view=new Proxy(bot,{get(o,k){if(Object.hasOwn(funcs,k))return funcs[k];return o[k];}});
 function flush(){
  if(!pending.size)return;
  const data=[...pending.values()].map(x=>JSON.stringify(x)).join('\n');
  fs.appendFileSync(file,data+'\n');pending.clear();
 }
 const invalidate=()=>{dirty=true;revision++};
 let clock,saver;
 const result={view,allow_xray,at,see,find,scan,flush,invalidate,absorb,terrain,get revision(){return revision},close(){
  clearInterval(clock);clearInterval(saver);flush();
  for(const e of ['blockUpdate','chunkColumnLoad','chunkColumnUnload','respawn'])bot.off(e,invalidate);
 }};
 views.set(bot,result);views.set(view,result);raws.set(view,bot);
 if(auto){
  for(const e of ['blockUpdate','chunkColumnLoad','chunkColumnUnload','respawn'])bot.on(e,invalidate);
  clock=setInterval(()=>{if(bot.entity&&bot.health>0&&!bot.isSleeping)scan()},220);
  saver=setInterval(flush,12000);
 }
 return result;
}
export function sightRevision(bot){return views.get(bot)?.revision;}
export function visibleTypes(bot,d=8){
 const a=views.get(bot);if(!a)return [];
 const types=new Set();
 const ids=Object.values(bot.registry.blocksByName).filter(b=>!/^(air|cave_air|void_air)$/.test(b.name)).map(b=>b.id);
 for(const p of a.find({matching:ids,maxDistance:d,count:10000},!a.allow_xray)){
  const b=a.at(p,!a.allow_xray);if(b)types.add(b.name);
 }
 return [...types];
}
export function freshAt(bot,p){return views.get(bot)?.at(p,true)??null;}
export function visibleSearch(bot,opts){return views.get(bot)?.find(opts,true)??bot.findBlocks(opts);}
