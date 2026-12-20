import fs from 'node:fs';
import {start,configure,prepare} from '../server/instance.mjs';
import {connect} from '../client/game/agent.js';
import {setTimeout as sleep} from 'node:timers/promises';
import {versions} from '../server/components.mjs';
import path from 'node:path';
import net from 'node:net';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import mf from '../client/game/node_modules/mineflayer/index.js';
import {runScript} from '../client/player/scripts.mjs';
import {camera} from '../client/player/camera.mjs';
async function checkPublic(){
 const ver=({'1.21.10':773,'26.1.2':775,'26.4.1':779})[v];
 const c=net.createConnection({host:'127.0.0.1',port:55261});c.setTimeout(6000,()=>c.destroy());
 await once(c,'connect');
 const host=Buffer.from('localhost'),hello=Buffer.concat([Buffer.of(0,(ver&127)|128,ver>>7,host.length),host,Buffer.of(55261>>8,55261&255,1)]);
 c.write(Buffer.concat([Buffer.of(hello.length),hello,Buffer.of(1,0)]));
 try{
   const [data]=await once(c,'data');
   const status=JSON.parse(data.subarray(data.indexOf(123)).toString());
   console.log('public client protocol',status.version.protocol);
   assert.equal(status.version.protocol,ver);
 }finally{c.destroy();}
}
const v=process.argv[2];
if(!versions.includes(v)||process.argv[3]!=='--eula-accepted'){
    throw Error('Read https://www.minecraft.net/eula and confirm acceptance before running the server tests. Pass a supported version followed by --eula-accepted.');
}
fs.mkdirSync('work',{recursive:true});
const dir=fs.mkdtempSync('work/minecraft-'+v+'-');
await prepare(dir,{version:v,voice:true,network:false,port:55261});
fs.writeFileSync(dir+'/game/server.properties','level-type=minecraft:flat\nspawn-protection=0\nview-distance=4\nsimulation-distance=4\ngamemode=survival\nspawn-monsters=false\n');
fs.writeFileSync(dir+'/game/eula.txt','eula=true\n');
const {pair}=configure(dir);
const version=(v==='1.21.10'?'1.21.9':'26.1');
const log=s=>fs.appendFileSync(dir+'/run.log',s+'\n');
fs.writeFileSync(dir+'/run.log','');
let running,bot,socket,timeout;
try{
 running=await start(dir,process.env.CEM_TEST_JAVA||'java',log);
 console.log('launched',v);
 await checkPublic();
 timeout=setTimeout(()=>{console.log('timed out');bot?.quit();socket?.destroy();void running.stop();},46000);
 const wait=async(fn,name)=>{for(let i=0;i<180;i++){if(fn())return;await sleep(100);}throw Error(name);};
 const negative=async (port,username,fakeHost)=>{
   const n=mf.createBot({host:'127.0.0.1',port,username,auth:'offline',version,fakeHost,viewDistance:3});
   let spawned=false,ended=false;
   n.on('error',()=>{});n.on('spawn',()=>spawned=true);n.on('end',()=>ended=true);
   try{await wait(()=>ended||spawned,'expected disconnect');assert(!spawned);console.log('rejected',username,port);}finally{n.quit();}
 };
 await negative(55919,'Cem','invalid.invalid');
 await sleep(1800);
 await negative(55919,'WrongName',pair.link+'.invalid');
 if(v!=='26.4.1')await negative(55916,'NoProxy');
 await sleep(1800);
 process.env.CEM_LINK=pair.link;
 const agent=connect(version,55919);
 bot=agent.bot;let spawned=false,ended=false;
 const send=bot._client.write.bind(bot._client);
 bot._client.write=(n,d)=>{if(/position|flying|look|input|tick_end/.test(n))log(n+' '+JSON.stringify(d));return send(n,d);};
 agent.handleMessage=async()=>{};
 agent.startEvents=()=>{spawned=true;};
 bot.on('end',()=>ended=true);
 await wait(()=>spawned||ended,'spawn timeout');assert(spawned,'Cem did not join');
 await bot.waitForChunksToLoad();
 console.log('spawn',bot.username,bot.version,bot.entity.position);
 const pos=bot.entity.position.clone();
 await runScript(bot,'Scout','bot.setControlState("forward",true); bot.waitForTicks(14); bot.clearControlStates(); return bot.food;',{});
 await sleep(250);
 assert(bot.entity.position.distanceTo(pos)>.2,'no movement');
 console.log('moved',bot.entity.position);assert(!ended,'kicked during movement');
 await sleep(3000);assert(!ended,'kicked after movement');
 const view=camera(bot);
 try {const p=await view.look();assert(p.png.length>1000);console.log('camera rendered');}finally{view.close();}
 socket=net.createConnection({port:55918,host:'127.0.0.1'});
 let data=Buffer.alloc(0);
 socket.on('data',b=>{data=Buffer.concat([data,b]);});
 await once(socket,'connect');
 socket.write(Buffer.from(pair.voiceKey,'hex'));
 await wait(()=>data.length>=4,'voice auth');assert.equal(data.readInt32BE(0),-1);socket.write(Buffer.from('ffffffff','hex'));
 await wait(()=>data.length>=16,'roster timeout');assert.equal(data.readInt32BE(4),-2);assert.equal(data.readInt32BE(8),-8);
 assert(!ended);
 console.log('PASS',v,'voice handshake, roster, movement, private gate');
}catch(e){console.log('FAILED',v,e.message);process.exitCode=1;}
finally{clearTimeout(timeout);socket?.destroy();bot?.quit();await running?.stop();}

