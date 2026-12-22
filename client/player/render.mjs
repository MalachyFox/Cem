import {workerData as s,parentPort} from 'node:worker_threads';
import {deflateSync,crc32} from 'node:zlib';
const {ids,w,depth,palette,actors,eye,yaw,pitch,daylight}=s;
const W=512,H=288,F=H/2/Math.tan(70*Math.PI/360),pixels=Buffer.alloc((W*3+1)*H),dist=new Float32Array(W*H);
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
function chunk(key,v){const p=Buffer.concat([Buffer.from(key),v]);return Buffer.concat([u32(v.length),p,u32(crc32(p))]);}
function png(){return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([u32(W),u32(H),Buffer.of(8,2,0,0,0)])),chunk('IDAT',deflateSync(pixels,{level:3})),chunk('IEND',Buffer.alloc(0))]);}
// A semantic preview for the player. No Minecraft textures are distributed.
const materials=[
    [/diamond/,0x56dfd4],[/emerald/,0x28ad6b],[/redstone/,0xd04941],[/gold/,0xe6c13f],[/iron/,0xc4aca0],
    [/copper/,0xc77855],[/coal|blackstone/,0x37373d],[/obsidian/,0x251c38],[/lapis/,0x3757b9],
    [/water/,0x3274cf],[/lava|fire/,0xf46b27],[/ice|glass/,0x92cbe8],[/snow|white|quartz/,0xeef4fc],
    [/leaves|grass|moss|vine|crop|fern/,0x6f9d41],[/sand|end_stone/,0xe2cf92],[/dirt|mud|farmland/,0x805837],
    [/birch/,0xd9c795],[/dark_oak|spruce/,0x715133],[/oak|planks|log|chest|crafting_table/,0xad804d],
    [/deepslate|bedrock/,0x565960],[/stone|gravel|andesite/,0x888889],[/brick|netherrack/,0x944c3c],
    [/torch|lantern|glow/,0xffcc60],[/wool|bed/,0xba4f59]
];
function texture(name){
    const color=materials.find(([pattern])=>pattern.test(name))?.[1]??0x96897c;
    return Uint32Array.from({length:256},(_,i)=>{
        const edge=(i%16===0||i<16)?-15:0;
        const offset=edge+((i*37+(i>>4)*23)%13)-6;
        return [16,8,0].reduce((rgb,shift)=>(rgb<<8)|Math.max(0,Math.min(255,((color>>shift)&255)+offset)),0);
    });
}
const mats=palette.map((v,i)=>{
    if(i<2)return null;
    const n=v.name,fluid=/^(water|lava)$/.test(n);
    if(!v.shapes?.length&&!fluid&&!/glass|leaves|snow_block/.test(n))return null;
    const side=texture(n==='grass_block'?'dirt':n),top=n==='grass_block'?texture(n):side;
    const boxes=v.shapes?.length?v.shapes:[[0,0,0,1,fluid?.89:1,1]];
    const cube=boxes.length===1&&boxes[0].join('')==='000111';
    return {side,top,bottom:side,cube,boxes,color:n==='water'?0x3472cf:0x938c81};
});
const sky=daylight?[150,195,248]:[25,34,66];
const sin=Math.sin(yaw),cos=Math.cos(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
const {x:X,y:Y,z:Z}=eye;
const surfaceCounts=new Uint32Array(palette.length),seen=new Map();
let centerHit=null;
const byte=v=>Math.min(255,Math.max(0,v));
function pixel(x,y,r,g,b){const i=y*(W*3+1)+x*3+1;pixels[i]=byte(r);pixels[i+1]=byte(g);pixels[i+2]=byte(b);}
function ray(px,py,u,v){
    const dx=-sin*(cp-sp*v)+cos*u||1e-9,dy=sp+cp*v||1e-9,dz=-cos*(cp-sp*v)-sin*u||1e-9;
    let x=Math.floor(X),y=Math.floor(Y),z=Math.floor(Z),t=.001,face=0;
    const ax=Math.abs(1/dx),ay=Math.abs(1/dy),az=Math.abs(1/dz),sx=Math.sign(dx),sy=Math.sign(dy),sz=Math.sign(dz);
    let tx=(x+(sx>0?1:0)-X)/dx,ty=(y+(sy>0?1:0)-Y)/dy,tz=(z+(sz>0?1:0)-Z)/dz;
    while(x>=0&&x<w&&y>=0&&y<depth&&z>=0&&z<w){
        const id=ids[(y*w+z)*w+x],m=mats[id];
        if(id===1)break;
        if(m){
            let hit=m.cube?t:Infinity,side=face;
            if(!m.cube)for(const box of m.boxes){
                const a=(x+box[dx>0?0:3]-X)/dx,b=(y+box[dy>0?1:4]-Y)/dy,c=(z+box[dz>0?2:5]-Z)/dz;
                const near=Math.max(a,b,c,.001),far=Math.min((x+box[dx>0?3:0]-X)/dx,(y+box[dy>0?4:1]-Y)/dy,(z+box[dz>0?5:2]-Z)/dz);
                if(near<far&&near<hit){hit=near;side=near===a?0:near===b?1:2;}
            }
            if(hit<Infinity){
                const a=X+dx*hit,b=Y+dy*hit,c=Z+dz*hit;
                const tex=side===1?(dy<0?m.top:m.bottom):m.side;
                const color=tex?tex[(Math.floor((side===0?c:a)*16)&15)+16*(Math.floor((side===1?c:-b)*16)&15)]:m.color;
                if(color){
                    surfaceCounts[id]++;seen.set((y*w+z)*w+x,id);
                    if(px===W/2&&py===H/2)centerHit={block:palette[id].name,distance:Math.round(hit*10)/10,x,y,z};
                    const fog=Math.min(.75,Math.max(0,(hit-18)/42)),shade=(daylight?1:.59)*(side===1?(dy<0?1:.57):side===0?.77:.9)*(1-fog);
                    pixel(px,py,(color>>16)*shade+sky[0]*fog,((color>>8)&255)*shade+sky[1]*fog,(color&255)*shade+sky[2]*fog);
                    dist[py*W+px]=hit;return;
                }
            }
        }
        if(tx<ty&&tx<tz){x+=sx;t=tx;tx+=ax;face=0;}else if(ty<tz){y+=sy;t=ty;ty+=ay;face=1;}else{z+=sz;t=tz;tz+=az;face=2;}
    }
    const l=1-Math.max(0,dy)*.21;pixel(px,py,sky[0]*l,sky[1]*l,sky[2]);dist[py*W+px]=999;
}
for(let y=0;y<H;y++)for(let x=0;x<W;x++)ray(x,y,(x+.5-W/2)/F,(H/2-y-.5)/F);
const visible=[],digits=['111101101101111','010110010010111','111001111100111','111001111001111','101101111001001','111100111001111','111100111101111','111001010010010','111101111101111','111101111001111'];
for(const a of actors){
    const x=a.position.x-X,y=a.position.y+a.height*.65-Y,z=a.position.z-Z,d=-sin*x-cos*z,f=cp*d+sp*y;
    if(f<.15)continue;
    const i=Math.round(W/2+F*(cos*x-sin*z)/f),j=Math.round(H/2-F*(cp*y-sp*d)/f);
    if(i<8||i>=W-8||j<8||j>=H-8||dist[j*W+i]<f-.15||visible.length>=9)continue;
    visible.push({marker:visible.length+1,name:a.name,distance:Math.round(Math.hypot(x,y,z))});
    for(let yy=-7;yy<7;yy++)for(let xx=-5;xx<5;xx++){
        const light=Math.abs(xx+.5)<3&&Math.abs(yy+.5)<5&&digits[visible.length][Math.floor((yy+5)/2)*3+Math.floor((xx+3)/2)]==='1';
        pixel(i+xx,j+yy,...(light?[255,229,113]:[24,30,33]));
    }
}
const surfaces=Array.from(surfaceCounts,(n,i)=>({name:palette[i]?.name,pixels:n}))
    .filter(b=>b.pixels>0).sort((a,b)=>b.pixels-a.pixels).slice(0,14);
parentPort.postMessage({png:png(),visible,surfaces,centerHit,indices:[...seen]});
