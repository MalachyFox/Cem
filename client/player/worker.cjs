'use strict';
// The game script lives inside QuickJS/WebAssembly. Only strings cross the VM
// boundary. The worker, never the Minecraft thread, may block on a game call.
const {parentPort,workerData}=require('node:worker_threads');
const {getQuickJS}=require('../game/node_modules/quickjs-emscripten');
const {mailbox,code,names}=workerData;
const status=new Int32Array(mailbox,0,2);
const data=new Uint8Array(mailbox,8);
async function run(){
    const Q=await getQuickJS();
    const vm=Q.newContext();
    vm.runtime.setMemoryLimit(24*1024*1024);
    vm.runtime.setMaxStackSize(512*1024);
    let deadline=Date.now()+1500;
    // Cache only read-only observations. A job might change a block and read
    // it back immediately. Never reuse values across scripts or watch ticks.
    const blocks=workerData.readonly&&!workerData.predicate ? new Map() : null;
    vm.runtime.setInterruptHandler(()=>Date.now()>deadline);
    const exchange=vm.newFunction('game',arg=>{
        if(vm.typeof(arg)!=='string')throw Error('Expected a game request');
        const msg=vm.getString(arg);
        if(msg.length>4096)throw Error('Game request too long');
        const cacheable=blocks && msg.startsWith('["block",') && msg.length<=100;
        if(cacheable&&blocks.has(msg))return vm.newString(blocks.get(msg));
        Atomics.store(status,0,0);
        parentPort.postMessage({op:msg});
        if(Atomics.wait(status,0,0,295000)==='timed-out')throw Error('Game operation timed out');
        deadline=Date.now()+1500;
        const response=Buffer.from(data.buffer,8,Atomics.load(status,1)).toString('utf8');
        if(cacheable&&blocks.size<16384&&response.startsWith('{"value":'))blocks.set(msg,response);
        return vm.newString(response);
    });
    vm.setProp(vm.global,'exchange',exchange);
    exchange.dispose();
    const boot=[
        '"use strict";',
        'function call(name,...args){const r=JSON.parse(exchange(JSON.stringify([name,...args])));if(r.error)throw Error(r.error);return r.value;}',
        'const bot={get health(){return call("status").health},get food(){return call("status").food},get entity(){return {position:call("position")}},inventory:{items:()=>call("items")},blockAt:p=>call("block",p.x,p.y,p.z),lookAt:p=>call("lookAt",p.x,p.y,p.z),swingArm:()=>call("swingArm"),setControlState:(key,enabled)=>call("control",key,enabled),clearControlStates:()=>call("clear"),activateItem:(off=false)=>call("activateItem",off),deactivateItem:()=>call("deactivateItem"),waitForTicks:n=>call("wait",n*50)};',
        'const eid=e=>e?.id??e;for(const n of ["inspect","attack","interact","mount"])bot[n]=e=>call(n,eid(e));',
        'Object.defineProperties(bot,{heldItem:{get:()=>call("held")},offhand:{get:()=>call("offhand")},vehicle:{get:()=>call("vehicle")}});',
        'Object.assign(bot,{status:()=>call("status"),equip:(name,slot="hand")=>call("wear",name,slot),unequip:(slot="hand")=>call("unequip",slot),approach:(e,r=2)=>call("approach",eid(e),r),activateBlock:(p,face="up")=>call("activateBlock",p.x,p.y,p.z,face),drive:(keys,ticks=10)=>call("drive",keys,ticks),dismount:()=>call("dismount")});',
        'bot.fish=(timeout=42)=>call("fish",timeout);bot.glide=()=>call("glide");const events={next:(types,{target=0,timeoutTicks=20}={})=>call("event",types,eid(target),timeoutTicks)};',
        'const screen={read:()=>call("screen"),slot:i=>call("slot",i),click:(slot,kind="left",id=screen.read().id)=>call("click",id,slot,kind),choose:(index,id=screen.read().id)=>call("choose",id,index),close:(id=screen.read().id)=>call("close",id)};bot.readMap=()=>call("map");',
        'bot.selectSlot=slot=>call("selectSlot",slot);bot.cancelUse=()=>call("cancelUse");bot.dig=p=>call("dig",p.x,p.y,p.z);bot.place=(p,face="up",half="bottom",off=false)=>call("place",p.x,p.y,p.z,face,half,off);',
        'bot.writeSign=(lines,back)=>back===undefined?call("writeSign",lines):call("writeSign",lines,back);bot.writeBook=pages=>call("writeBook",pages);',
        'class Vec3{constructor(x,y,z){this.x=x;this.y=y;this.z=z}offset(x,y,z){return new Vec3(this.x+x,this.y+y,this.z+z)}floored(){return new Vec3(Math.floor(this.x),Math.floor(this.y),Math.floor(this.z))}distanceTo(v){return Math.hypot(this.x-v.x,this.y-v.y,this.z-v.z)}}',
        'const skills={},world={};function checkpoint(value){call("checkpoint",JSON.stringify(value).slice(0,700))}',
        'for(const n of '+JSON.stringify(names.skills)+')skills[n]=(b,...args)=>call(n,...args);',
        'for(const n of '+JSON.stringify(names.world)+')world[n]=(b,...args)=>call(n,...args);',
        'function log(b,...args){call("log",args.map(a=>typeof a==="string"?a:JSON.stringify(a)).join(" ").slice(0,'+(workerData.readonly?3500:900)+'))}',
        'const console={log:(...args)=>log(bot,...args)};',
        'const args=JSON.parse('+JSON.stringify(JSON.stringify(workerData.args))+');',
        'const AsyncBody=(async function(){}).constructor;',
        'async function use(name,args={}){ const source=call("skillSource",name);return new AsyncBody("args",source)(args); }',
        'globalThis.finished=false;globalThis.failure="";',
        '(async function(){\n'+code+'\n})().then(v=>{if(v!==undefined)log(bot,v);globalThis.finished=true},err=>{globalThis.failure=String(err).slice(0,480);globalThis.finished=true});'
    ].join('\n');
    const evaluate=src=>{
        const result=vm.evalCode(src);
        if(result.error){
            const err=vm.dump(result.error);result.error.dispose();
            throw Error(String(err?.message||err).slice(0,480));
        }
        result.value.dispose();
    };
    try{
        evaluate(boot);
        const jobs=vm.runtime.executePendingJobs(3000);
        if(jobs.error){jobs.error.dispose();throw Error('Script interrupted');}
        evaluate('if(!globalThis.finished)throw Error("Script did not finish");if(globalThis.failure)throw Error(globalThis.failure)');
    }finally{vm.dispose();}
}
run().then(()=>parentPort.postMessage({done:true}),err=>parentPort.postMessage({error:String(err.message).slice(0,500)}));
