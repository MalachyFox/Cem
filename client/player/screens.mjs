import {setTimeout as sleep} from 'node:timers/promises';
import {crc32,deflateSync} from 'node:zlib';
const state=new WeakMap();
// Script calls use a view of the player, but packets arrive on the original
// player. The Minecraft connection is identical for the two handles.
const session=bot=>state.get(bot._client);
export function installScreens(bot){
    if(!bot._client?.on||session(bot))return;
    const s={maps:new Map(),props:{}};
    state.set(bot._client,s);
    bot._client.on('open_sign_entity',p=>{s.sign={...p,at:Date.now()};});
    bot._client.on('map',p=>{
        const id=p.itemDamage;
        let m=s.maps.get(id);
        if(!m){
            if(s.maps.size>=16)s.maps.delete(s.maps.keys().next().value);
            s.maps.set(id,m={id,pixels:Buffer.alloc(128*128),markers:[]});
        }
        m.scale=p.scale;m.locked=p.locked;m.at=Date.now();
        if(p.icons)m.markers=p.icons.slice(0,128).map(i=>({
            name:bot.registry.mapIcons?.[i.type]?.name??i.type,x:64+i.x/2,z:64+i.z/2,direction:i.direction
        }));
        if(!p.columns||!p.rows||p.x+p.columns>128||p.y+p.rows>128||p.data?.length!==p.rows*p.columns)return;
        for(let row=0;row<p.rows;row++)m.pixels.set(p.data.subarray(row*p.columns,(row+1)*p.columns),(row+p.y)*128+p.x);
    });
    bot._client.on('open_window',()=>{s.props={};});
    bot._client.on('craft_progress_bar',p=>{
        if(p.windowId===bot.currentWindow?.id)s.props[p.property]=p.value;
    });
}
const code=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const chunk=(name,data)=>{const body=Buffer.concat([Buffer.from(name),data]);return Buffer.concat([code(data.length),body,code(crc32(body))]);};
// Approximate map colors. Raw indices are also available to scripts.
const colors='d9c696 7fb238 f7e9a3 c7c7c7 ff0000 a0a0ff a7a7a7 007c00 ffffff a4a8b8 976d4d 707070 4040ff 8f7748 fffcf5 d87f33 b24cd8 6699d8 e5e533 7fcc19 f27fa5 4c4c4c 999999 4c7f99 7f3fb2 334cb2 664c33 667f33 993333 191919 faee4d 5cdbd5 4a80ff 00d93a 815631 700200 d1b1a1 9f5224 95576c 706c8a ba8524 677535 a04d4e 392923 876b62 575c5c 7a4958 4c3e5c 4c3223 4c522a 8e3c2e 251610 bd3031 943f61 5c191d 167e86 3a8e8c 562c3e 14b485 646464 d8af93 7fa796'.split(' ').map(h=>Buffer.from(h,'hex'));
function picture({pixels,markers}){
    const w=384,stride=w*3+1,raw=Buffer.alloc(w*stride);
    for(let y=0;y<w;y++)for(let x=0;x<w;x++){
        const n=pixels[Math.floor(y/3)*128+Math.floor(x/3)],rgb=colors[n>>2]??colors[0];
        const light=n<4?1:[.71,.86,1,.53][n&3],i=y*stride+1+x*3;
        for(let k=0;k<3;k++)raw[i+k]=rgb[k]*light;
    }
    for(const m of markers)for(let a=-5;a<=5;a++)for(let b=-5;b<=5;b++){
        const x=Math.round(3*m.x)+a,y=Math.round(3*m.z)+b;
        if(x<0||y<0||x>=w||y>=w||Math.abs(a)+Math.abs(b)>5)continue;
        const i=y*stride+1+x*3;
        raw.writeUIntBE(Math.abs(a)+Math.abs(b)===5?0x151515:m.name==='player'?0xffffff:0xff4030,i,3);
    }
    return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([code(w),code(w),Buffer.of(8,2,0,0,0)])),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
function heldMap(bot){
    if(bot.heldItem?.name!=='filled_map')throw Error('Hold a filled map first.');
    const id=bot.heldItem.componentMap?.get('map_id')?.data;
    const map=session(bot)?.maps.get(id);
    if(!map)throw Error('Waiting for map updates. Hold it for a moment.');
    return map;
}
export function mapData(bot,includePixels=true){
    const {pixels,...m}=heldMap(bot);
    return {...m,blocksPerPixel:2**m.scale,known:pixels.reduce((n,p)=>n+Number(p>=4),0),
        ...(includePixels?{rows:Array.from({length:128},(_,i)=>Array.from(pixels.subarray(i*128,i*128+128)))}:{})};
}
export function mapView(bot){
    return {png:picture(heldMap(bot)),data:{...mapData(bot,false),legend:'North up. Markers in 128x128 pixel coordinates. White player, red other markers, approximate colors.'}};
}
export const screenOps={writeSign:"lb",writeBook:"l",screen:'',slot:'i',click:'iis',choose:'ii',close:'i',map:''};
export const screenReads=['screen','slot','map'];
function brief(i){
    return i?{name:i.name,slot:i.slot,count:i.count,damage:i.durabilityUsed??undefined,max:i.maxDurability??undefined}:null;
}
export async function screenCall(bot,method,[id,index,kind]){
    const w=bot.currentWindow||bot.inventory;
    const pending=()=>{const p=session(bot)?.sign;return p&&Date.now()-p.at<=30000?p:null};
    if(method==='writeSign'){
        let sign=pending();
        for(let n=0;!sign&&n<20&&!bot.interrupt_code;n++){await sleep(50);sign=pending()}
        if(!sign||bot.interrupt_code)throw Error('No sign editor open. Face the sign, use an empty hand to activate it and try again.');
        const back=!sign.isFrontText;
        if(index!==undefined&&back!==index)throw Error('The '+(back?'back':'front')+' is open. Omit the side argument to write here, or move around to edit the other face.');
        const b=bot.blockAt(bot.entity.position.clone().set(sign.location.x,sign.location.y,sign.location.z));
        if(!b?.name.endsWith('sign')||b.observation!=='visible'||bot.entity.position.distanceTo(b.position)>5)throw Error('Move closer and face the open sign.');
        if(id.length>4||id.some(line=>line.length>45))throw Error('Use at most four lines, 45 characters each.');
        const expected=Array.from({length:4},(_,i)=>id[i]??'').join('\n');
        session(bot).sign=null;bot.updateSign(b,expected,back);
        for(let n=0;n<40&&!bot.interrupt_code;n++){
            await sleep(50);
            const check=bot.blockAt(b.position);
            if(check?.name!==b.name||check.observation!=='visible')break;
            const text=check.getSignText?.()[Number(back)];
            if(typeof text==='string'&&text.replace(/\n+$/,'')===expected.replace(/\n+$/,''))return {sent:true,confirmed:true,side:back?'back':'front'};
        }
        throw Error('Sign text not confirmed. Face it and check both sides before retrying.');
    }
    if(method==='writeBook'){
        if(bot.heldItem?.name!=='writable_book'||bot.currentWindow)throw Error('Hold a writable book.');
        const hand=bot.quickBarSlot;
        // An inventory swap and an edit can cross in flight. Wait for the held
        // stack to settle and only report success on a matching page update.
        await sleep(160);
        if(bot.interrupt_code||bot.heldItem?.name!=='writable_book'||bot.quickBarSlot!==hand)throw Error('Book moved.');
        const current=()=>bot.inventory.slots[36+hand]?.componentMap?.get('writable_book_content')?.data?.pages;
        const matches=()=>{const pages=current();return pages?.length===id.length&&pages.every((p,i)=>p.content===id[i]);};
        if(!matches())bot._client.write('edit_book',{hand,pages:id});
        for(let t=0;t<50&&!bot.interrupt_code;t++){
            if(matches())return {verified:true,pages:id.length};
            await sleep(50);
        }
        throw Error('Book edit was not confirmed. Check the held book.');
    }
    if(method==='map')return mapData(bot);
    if(method==='screen')return {id:w.id,type:w.type,title:w.title,inventoryStart:w.inventoryStart,inventoryEnd:w.inventoryEnd,
        cursor:brief(w.selectedItem),size:w.slots.length,items:w.slots.filter(Boolean).map(brief),properties:bot.currentWindow?session(bot)?.props:{},
        signEditor:pending()?{position:pending().location,side:pending().isFrontText?'front':'back'}:undefined};
    if(method==='slot'){
        const i=w.slots[id];if(!i)return null;
        const detail={...brief(i),components:{}};
        for(const [k,v] of i.componentMap||[]){
            if(!['custom_name','lore','damage','enchantments','stored_enchantments','map_id','potion_contents','written_book_content','writable_book_content','trim','food','dyed_color','repair_cost','bundle_contents','container'].includes(k))continue;
            const str=JSON.stringify(v.data,(_,x)=>typeof x==='bigint'?String(x):x);
            if(str)detail.components[k]=str.length>12000?str.slice(0,12000):JSON.parse(str);
        }
        return detail;
    }
    if(id!==w.id)throw Error('Screen changed. Read it again.');
    if(method==='close'){
        if(w.selectedItem)throw Error('Put the cursor stack down first.');
        if(bot.currentWindow)bot.closeWindow(w);
        return true;
    }
    if(method==='choose'){
        if(!bot.currentWindow||!/^minecraft:(enchantment|enchanting|loom|stonecutter|lectern)/.test(w.type)||index>255)throw Error('No supported button here.');
        bot._client.write('enchant_item',{windowId:id,enchantment:index});return {sent:true};
    }
    if(index>=w.slots.length||!['left','right','shift'].includes(kind))throw Error('Choose a slot and left, right or shift.');
    await bot.clickWindow(index,kind==='right'?1:0,kind==='shift'?1:0);
    return {cursor:brief(w.selectedItem),slot:brief(w.slots[index])};
}
