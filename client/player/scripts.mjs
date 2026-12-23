import {perceived,visibleTypes,freshAt} from './perception.mjs';
import {collectDrops} from './drops.mjs';
import pf from '../game/node_modules/mineflayer-pathfinder/index.js';
import {installScreens,screenOps,screenReads,screenCall} from './screens.mjs';
import {glide,fish,nextEvent,types} from './timing.mjs';
import {Worker} from 'node:worker_threads';
import {Vec3} from '../game/node_modules/vec3/wrapper.mjs';
import * as skills from '../game/src/agent/library/skills.js';
import * as world from './world.mjs';

import {interactionOps,interactionReads,inspect,interactCall} from './interactions.mjs';
const protocol={
    collectBlock:'sn', pickupNearbyItems:'d', collectDrops:'d', craftRecipe:'sn', smeltItem:'sn', clearNearestFurnace:'',
    placeBlock:'sxxxs', breakBlockAt:'xxx', fillBlocks:'sxxxxxx', placeTorchHere:'',
    equip:'s',consume:'s',putInChest:'sn',takeFromChest:'sn',viewChest:'',
    giveToPlayer:'spn',discard:'sn',goToPosition:'xxxd',goToNearestBlock:'sdd',
    goToNearestEntity:'sdd',goToPlayer:'pd',followPlayer:'pdt',moveAway:'d',stay:'t',
    goToBed:'',tillAndSow:'xxxs',activateNearestBlock:'s',useDoor:'',useToolOn:'ss',
    tradeWithVillager:'iin',showVillagerTrades:'i',swimToSurface:'t',swimToShore:'',
    goToSurface:'',digDown:'d',avoidEnemies:'dt',defendSelf:'d',eatToHeal:'',
    isSheltered:'',hasMeleeWeapon:'',shouldEatToHeal:'',isWaterBlockAt:'xxx'
};
const reads={find:"ss",recipes:"s",
    getTerrain:'d',getFacing:'',getTarget:'d',getVisibleBlocks:'ad',getDimension:'',getDay:'',getTimeOfDay:'',getWeather:'',
    getPosition:'',getInventoryCounts:'',getCraftableItems:'',getBiomeName:'',getNearbyEntityTypes:'',
    getNearbyBlockTypes:'d',getNearestBlock:'sd',getNearestBlocks:'adn',getNearbyEntities:'d',
    getNearbyPlayerNames:'',getBlockAtPosition:'ooo',getSurroundingBlocks:'',scanBlocks:'xxxxxx',
    getNearestFreeSpace:'dd',shouldPlaceTorch:''
};
const direct={selectSlot:'i',cancelUse:'',...screenOps,glide:"",fish:"t",event:"eii",...interactionOps,activateItem:'b',deactivateItem:'',block:'xxx',status:'',items:'',position:'',lookAt:'xxx',swingArm:'',control:'sb',clear:'',wait:'w'};
const names={skills:Object.keys(protocol),world:Object.keys(reads)};
const block=b=>b?{observation:b.observation,seenAt:b.seenAt,name:b.name,type:b.type,position:b.position,boundingBox:b.boundingBox,properties:b.getProperties?.(),light:b.light,skyLight:b.skyLight,...(b.name?.endsWith('sign')?{text:b.signText,backText:b.getSignText?.()[1]}:{} )}:null;
const validName=x=>typeof x==='string' && /^[A-Za-z0-9_]{1,68}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
function validate(kind,arg,player,bot){
    if(kind==='l')return Array.isArray(arg)&&arg.length>0&&arg.length<=50&&arg.every(s=>typeof s==='string'&&s.length<=256&&!/[\x00-\x1f§]/.test(s));
    if(kind==='e')return Array.isArray(arg)&&arg.length<=types.length&&arg.every(e=>types.includes(e));
    if(kind==='h')return ['off-hand','hand','head','torso','legs','feet'].includes(arg);
    if(kind==='k')return Array.isArray(arg)&&arg.length<=6&&arg.every(k=>['forward','back','left','right','up','down'].includes(k));
    if(kind==='a')return validName(arg)||Array.isArray(arg)&&arg.length<=40&&arg.every(validName);
    if(kind==='s')return validName(arg);
    if(kind==='p')return arg===player||typeof arg==='string'&&Object.hasOwn(bot.players??{},arg);
    if(kind==='b')return typeof arg==='boolean';
    return Number.isFinite(arg)&&({
        x:Math.abs(arg)<30000000,o:Math.abs(arg)<=128,n:Number.isInteger(arg)&&arg>0&&arg<=256,
        i:Number.isSafeInteger(arg)&&arg>=0&&arg<=2147483647,d:arg>=0&&arg<=96,
        t:arg>=0&&arg<=240,w:arg>=0&&arg<=30000
    })[kind];
}
function cancelUse(bot,opts){
    if(!opts.using)return;
    // Releasing a drawn bow fires it. Switch hotbar slots to cancel the draw.
    if(!opts.offhand&&['bow','crossbow','trident'].includes(bot.heldItem?.name)&&Number.isInteger(bot.quickBarSlot)){
        const selected=bot.quickBarSlot;
        bot.setQuickBarSlot((selected+1)%9);
        bot.setQuickBarSlot(selected);
    }else bot.deactivateItem();
    opts.using=false;
}
async function dispatch(bot,player,req,opts){
    if(!Array.isArray(req))throw Error('Expected a game call');
    let [method,...args]=req;
    if(typeof method!=='string')throw Error('Expected a method name');
    if(method==='skillSource'){
        const got=opts.book?.read(args[0]);
        if(!got?.code)throw Error('No such saved skill');
        return got.code;
    }
    if(method==='checkpoint'){
        if(opts.survey||typeof args[0]!=='string')throw Error('No checkpoint here');
        opts.checkpoint?.(args[0].slice(0,700));return true;
    }
    if(method==='log'){
        if(typeof args[0]!=='string')throw Error('Expected a message');
        if(opts.survey){opts.report.push(args[0].slice(0,3500));return true;}
        if((bot.output?.length||0)<12000)skills.log(bot,args[0].replace(/[\x00-\x1f§]/g,' ').slice(0,900));
        return true;
    }
    const group=[protocol,reads,direct].find(map=>Object.hasOwn(map,method));
    if(opts.survey&&group!==reads&&![...screenReads,...interactionReads,'block','status','position','items'].includes(method))throw Error('Read-only survey');
    if(!group)throw Error('Unavailable game operation');
    if(method==='giveToPlayer'&&(args[1]!==player||typeof args[0]!=='string'))
        throw Error('Use await skills.giveToPlayer(bot, item_name, requesting_player_name, count). Check inventory first.');
    const sig=group[method];
    if(args.length>sig.length||args.some((arg,i)=>!validate(sig[i],arg,player,bot)))throw Error('Check arguments for '+method);
    if(/[sxapihkl]/.test(sig.slice(args.length))&&!(method==='placeBlock'&&args.length===4)&&!(method==='tillAndSow'&&args.length===3)&&!(method==='consume'&&!args.length))throw Error('Missing argument for '+method);
    const [x,y,z]=args;
    const near=(a,b,c)=>Math.abs(a-bot.entity.position.x)<=160&&Math.abs(c-bot.entity.position.z)<=160&&b>=-64&&b<=319;
    if(sig.includes('xxx')){
        const offset=sig.indexOf('xxx');
        if(!near(...args.slice(offset,offset+3)))throw Error('Travel within 160 blocks of the target first');
        if(sig.endsWith('xxxxxx')){
            const [a,b,c,d,e,f]=args.slice(offset);
            if(!near(d,e,f)||(Math.abs(d-a)+1)*(Math.abs(e-b)+1)*(Math.abs(f-c)+1)>2048)throw Error('Build or scan a smaller section');
        }
    }
    if(Object.hasOwn(screenOps,method))return screenCall(bot,method,args);
    if(['activateBlock','dig','place'].includes(method)&&!freshAt(bot,new Vec3(x,y,z)))throw Error('Target occluded or outside observation range. Move to get a clear view.');
    if(Object.hasOwn(interactionOps,method))return interactCall(bot,method,args);
    switch(method){
        case 'collectDrops':return collectDrops(bot,x,pf);
        case 'pickupNearbyItems':return (await collectDrops(bot,x,pf)).pickedUp;
        case 'find':{
            const index={block:'blocksByName',item:'itemsByName',entity:'entitiesByName'}[x];
            if(!index)throw Error('Choose block, item or entity.');
            return Object.keys(bot.registry[index]).filter(n=>n.includes(y)).slice(0,100);
        }
        case 'recipes':{
            const id=bot.registry.itemsByName[x]?.id;
            if(id==null)throw Error('Unknown item.');
            const name=i=>i==null?null:bot.registry.items[i.id??i]?.name??null;
            return (bot.registry.recipes[id]||[]).slice(0,48).map(r=>({grid:r.inShape?.map(row=>row.map(name)),
                ingredients:r.ingredients?.map(name),count:r.result.count}));
        }
        case 'glide':return glide(bot);
        case 'fish':return fish(bot,x);
        case 'event':return nextEvent(bot,x,y,z);
        case 'wait':{
            const end=Date.now()+x;
            while(Date.now()<end&&!bot.interrupt_code)await new Promise(r=>setTimeout(r,Math.min(70,end-Date.now())));
            return !bot.interrupt_code;
        }
        case 'selectSlot':if(x>8)throw Error('Choose hotbar slot 0..8.');bot.setQuickBarSlot(x);return true;
        case 'cancelUse':cancelUse(bot,opts);return true;
        case 'activateItem':bot.activateItem(x);opts.using=true;opts.offhand=!!x;return true;
        case 'deactivateItem':bot.deactivateItem();opts.using=false;return true;
        case 'status':return {health:bot.health,food:bot.food,oxygen:bot.oxygenLevel,position:bot.entity.position,velocity:bot.entity.velocity,onGround:bot.entity.onGround,flying:!!bot.entity.elytraFlying,yaw:bot.entity.yaw,pitch:bot.entity.pitch,water:bot.entity.isInWater,experience:bot.experience,effects:bot.entity.effects};
        case 'position':return bot.entity.position;
        case 'items':return bot.inventory.items().map(({name,count,slot,type})=>({name,count,slot,type}));
        case 'block':return block(bot.blockAt(new Vec3(x,y,z)));
        case 'lookAt':await bot.lookAt(new Vec3(x,y,z),true);return true;
        case 'control':
            if(!['jump','forward','back','left','right','sprint','sneak'].includes(x)||args.length!==2)throw Error('Bad movement control');
            bot.setControlState(x,y);return true;
        case 'clear':bot.clearControlStates();return true;
        case 'swingArm':bot.swingArm();return true;
        case 'isWaterBlockAt':{const b=bot.blockAt(new Vec3(x,y,z));return b?skills.isWaterBlock(b):null;}
        case 'getBlockAtPosition':return block(bot.blockAt(bot.entity.position.offset(x??0,y??0,z??0)));
        case 'getNearbyBlockTypes':return visibleTypes(bot,x??16);
        case 'getSurroundingBlocks':return [-1,0,1].map(n=>block(bot.blockAt(bot.entity.position.offset(0,n,0))));
        case 'getNearbyEntities':return world.getNearbyEntities(bot,x??16).slice(0,100).map(e=>inspect(bot,e,false)).filter(Boolean);
        case 'getNearestBlock':return block(world[method](bot,...args));
        case 'getNearestBlocks':return world.getNearestBlocks(bot,x,y??12,z??32).map(block);
    }
    if(method==='scanBlocks')return world.scanBlocks(bot,...args).replaceAll('unloaded (too far away to read)','unknown (outside sight and memory)').replaceAll('unloaded','unknown');
    if(group===reads)return await world[method](bot,...args);
    if(group===protocol)return await skills[method](bot,...args);
    throw Error('Unknown game operation');
}

export function runScript(bot,player,code,opts={}){
    installScreens(bot);
    const interrupted=()=>opts.survey?Boolean(opts.signal?.aborted):bot.interrupt_code;
    const started=Date.now();
    if(typeof code!=='string'||!code.trim()||code.length>12000)throw Error('Expected a short JavaScript function body');
    const mailbox=new SharedArrayBuffer(131080);
    const status=new Int32Array(mailbox,0,2);
    const data=new Uint8Array(mailbox,8);
    const worker=new Worker(new URL('./worker.cjs',import.meta.url),{
        workerData:{mailbox,code,names:opts.survey?{skills:[],world:names.world}:names,readonly:!!opts.survey,predicate:!!opts.predicate,args:opts.args??{}},env:{},execArgv:[],
        resourceLimits:{maxOldGenerationSizeMb:64,stackSizeMb:3}
    });
    return new Promise((resolve,reject)=>{
        let finished=false,last=Date.now(),inFlight=false,calls=0;
        const end=err=>{
            if(finished)return;
            finished=true;clearInterval(watch);worker.terminate();
            if(!opts.survey){
                try{cancelUse(bot,opts);}catch(e){err??=e;}
                try{bot.clearControlStates();}catch(e){err??=e;}
            }
            if(err)reject(err);else resolve();
        };
        const watch=setInterval(()=>{
            if(opts.survey&&Date.now()-started>(opts.predicate?1000:6000)){end(Error('Survey timeout'));return;}
            if(interrupted()){
                if(!inFlight)end(opts.survey?Error('Survey cancelled'):null);
            }else if(!inFlight&&Date.now()-last>5000)end(Error('Script computation timed out'));
        },80);
        worker.on('error',end);
        worker.on('exit',()=>{if(!finished)end(Error('Script worker stopped'));});
        worker.on('message',async m=>{
            if(finished)return;
            if(m.error){end(Error(m.error));return;}
            if(m.done||interrupted()){end();return;}
            if(opts.predicate&&++calls>48){end(Error('Keep the watch predicate under 48 game reads'));return;}
            inFlight=true;
            let response;
            try{
                const value=await dispatch(perceived(bot),player,JSON.parse(m.op),opts);
                response=Buffer.from(JSON.stringify({value:value??null}));
                if(response.length>data.length)throw Error('Ask for a smaller result');
            }catch(e){response=Buffer.from(JSON.stringify({error:String(e.message).slice(0,350)}));}
            inFlight=false;last=Date.now();
            if(finished)return;
            if(interrupted()){end();return;}
            data.set(response);Atomics.store(status,1,response.length);Atomics.store(status,0,1);Atomics.notify(status,0);
        });
    });
}

export const scriptInstructions=[
    'Call run_script with a JavaScript async function body. Split a very large project into reusable skills with args and await use("name",{...}). checkpoint(value) records progress during a script.',
    'Scripts run in a separate QuickJS VM. You have bot, skills, world, Vec3, log(bot, value). No imports, shell, files, external services, chat commands, timers or Node. Use plain JS loops and conditions for your current project. Avoid damaging existing builds. Use integer block positions. Inspect inventory and terrain, check results and return a concise factual report. Do not attack players.',
    'bot.entity.position gives {x,y,z}, bot.health, bot.food, bot.inventory.items(), bot.blockAt(new Vec3(x,y,z)), bot.lookAt(new Vec3(x,y,z)), bot.swingArm(), bot.setControlState(key,boolean), bot.clearControlStates(), bot.waitForTicks(n). Positions from queries are plain objects.',
    'Use game_api(query) to discover controls and examples on demand. Topics entities, items, combat, blocks, travel, screens, reactions and events. bot.inspect(e), bot.approach(e,2), bot.equip(name), bot.interact(e), bot.attack(e), bot.mount(e), bot.drive(keys,ticks), screen.read(), events.next(types,options). Editable starter skills are available through skills and use.',
    'Use world.NAME(bot,...args) and await skills.NAME(bot,...args). All run in order. Signatures after bot: s=name, p=player name, n=count 1..256, d=distance <=96, x=absolute coordinate, o=offset, a=block name or list, t=seconds <=240, w=milliseconds <=30000, i=integer id/index. Trailing counts and distances optional. Use correct registry names. placeBlock side and tillAndSow seed are optional. getBlockAtPosition uses offsets. Coordinates within 160 blocks. Boxes <=2048 blocks. No fixed call count for surveys or body jobs. Each survey gets six seconds and reuses blockAt reads within that survey. Each script job gets five minutes. Watch predicates get 48 calls and one second per check.',
    'Deliver with await skills.giveToPlayer(bot, item_name, requesting_player_name, count). craftRecipe takes the number of recipe executions. One log recipe yields four planks. For placing, use await skills.placeBlock(bot, block_name, x, y, z) with no side by default. Check both the returned boolean and block name afterward. Failed skill calls do not necessarily throw. Never count an attempted operation as a success.',
    'world.getTimeOfDay(bot) gives {clock,ticks}, world.getDay(bot) gives {index,ordinal} and world.getWeather(bot) gives weather. Index starts at zero. world.getBiomeName(bot) gives the biome here.',
    'world.getTerrain(bot,radius=6) radius 1..16 returns {x0,z0,rows}. rows[dz][dx] is [surfaceY,blockName,source] at x0+dx,z0+dz or null, for known cells within 9 above and 14 below. Source is visible, remembered, or scan. Null means unseen. Use bot.lookAt to turn, then inspect again. Nearest block searches can include old observations. world.getTarget(bot) returns the block at your crosshair or null. Use checkpoint({step,progress,...}) in jobs to report actual effects for recovery. bot.activateItem() and bot.deactivateItem() use the held item.',
    'world.getVisibleBlocks(bot,["diamond_ore","deepslate_diamond_ore"],16) checks for exposed surfaces in any direction. world.getTarget(bot,16) checks just your crosshair.',
    'skills: '+JSON.stringify(protocol),'world: '+JSON.stringify(reads),
    'Check the properties a plan actually needs. A support can remain solid even when its material changes, as when covered grass turns to dirt. Inspect mismatches and adapt to the current world. Return concise results and say which step succeeded or failed.',
    'Example code body: const before=world.getInventoryCounts(bot); const crafted=await skills.craftRecipe(bot,"oak_planks",1); return {before,crafted,after:world.getInventoryCounts(bot)};'
].join('\n');


export async function survey(bot,code,signal,book){
    const report=[];
    await runScript(bot,null,code,{survey:true,report,signal,book});
    return report.join('\n').slice(-5200)||'No value. Return a concise result.';
}
