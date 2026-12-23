import {namesFor} from '../options.mjs';
import {installPerception} from './perception.mjs';
import {guardPlacement} from './placement.mjs';
import {speakingLook} from './speaking-look.mjs';
import {sharedVoice} from './team.mjs';
import fs from 'node:fs';
import {connect} from '../game/agent.js';
import {checkLogin,createMind} from './mind.mjs';
import {saveState,skillBook} from './tools.mjs';
import {body} from './body.mjs';
import {watchManager} from './watches.mjs';
import {starterReactions} from './reflexes.mjs';
import {hearing} from './hearing.mjs';
import {signals} from './signals.mjs';
import {roster} from './companions.mjs';
import path from 'node:path';
import { spokenName } from '../game/voice/names.cjs';
import { voiceBridge } from '../game/voice/bridge.mjs';

process.chdir(path.resolve(import.meta.dirname,'../game'));
const companions=namesFor(Number(process.env.CEM_COUNT??1));
const self=process.env.CEM_NAME??'Cem';
if(!companions.includes(self))throw Error('Unknown companion');
const config={bot:self,player:process.env.CEM_OWNER,shared:true,autonomous:true};
for(const name of [config.player,config.bot]) if(!/^[A-Za-z0-9_]{3,16}$/.test(name))throw Error('Invalid player name');
if(config.player.toLowerCase()===config.bot.toLowerCase())throw Error('The companion needs a separate name.');
const spokenStop=new RegExp('^(?:'+config.bot+'[,\\s.]+)?stop[.!?]*$','i');
await checkLogin();
const player=config.player;
const version=process.env.CEM_PROTOCOL;
const port=Number(process.env.CEM_MC_PORT);
if(!['1.21.9','26.1'].includes(version)||!Number.isInteger(port)||port<1024||port>65535)throw Error('Start Cem from the host launcher.');
const agent=connect(version,port,self);
agent.bot.once('end',()=>setTimeout(()=>process.exit(0),2400).unref());
// One input stream. Proximity is determined by the server before audio arrives.
let rosterLive=false,locations;
const here=name=>name!==config.bot&&/^[A-Za-z0-9_]{3,16}$/.test(name)&&Object.hasOwn(agent.bot?.players??{},name);
const close=name=>here(name)&&agent.bot.players[name].entity?.position?.distanceTo(agent.bot.entity.position)<=24;
let gesture;
const callbacks={
    onPlayback:(user,ms)=>gesture?.message({speakingTo:user,until:Date.now()+ms}),
    roster:text=>{
        locations?.receive(text);
        if(!rosterLive&&locations){console.log('CEM_ROSTER ready');rosterLive=true;}
    },
    heard:(text,user,at)=>agent.handleMessage(user,text,true,at)
};
const voice=process.env.CEM_SHARED_VOICE?sharedVoice(callbacks,close):
    process.env.CEM_VOICE_KEY?voiceBridge(callbacks):null;

const dir=path.resolve(process.env.CEM_DATA,self),saveFile=dir+'/projects.json';
fs.mkdirSync(dir,{recursive:true});
const fresh=!fs.existsSync(saveFile);
const life=fresh?{paused:false,request:null,independent:null,memories:[]}:JSON.parse(fs.readFileSync(saveFile,'utf8'));
const save=()=>saveState(saveFile,life);
const current=()=>life.request||life.independent;
let ready=false,mind,motor,thinking=false,conversations=0,stopPending=false,revision=0,next=Infinity,errors=0;
const alerts=signals();
const schedule=(ms=0)=>{next=Date.now()+(alerts.pending().length?Math.min(150,ms):ms);};
function wake(event){
    alerts.post(event);
    next=Math.min(next,Date.now()+150);
}
function deliver(user,mode,text,at){
    if(mode==='chat'&&!Object.keys(agent.bot.players).some(here))return;
    const s=String(text||'').replace(/[\x00-\x1f\x7f§]/g,' ').trim().slice(0,190);
    if(!s||/^[!/]/.test(s)||/[<>]/.test(s)||s.includes(String.fromCharCode(96)))return;
    if(mode==='voice'&&!close(user))return;
    if(mode==='voice'){if(!voice?.speak(s,user,at))return;}
    else agent.bot.chat(s);
    console.log('CEM_SAY',mode);
    return true;
}


function jobState(){
    const g=current();
    return {goal:g?.goal,note:g?.note||undefined,requestedBy:g?.user,progress:g?.progress,
        running:motor?.describe()||null,last:life.lastJob||g?.attempts?.at(-1),
        paused:life.paused||undefined,alerts:alerts.pending()};
}
function result(g,entry){
    life.lastJob=entry;
    if(g){
        g.attempts=[...(g.attempts||[]),entry].slice(-6);
        delete g.running;
        delete g.runningId;
        if(entry.checkpoint)g.progress=entry.checkpoint;
    }
    save();
}
function changed(job){
    const g=job.project;
    if(!g)return;
    g.running=job.label;g.runningId=job.id;
    if(job.checkpoint)g.progress=job.checkpoint;
    if(!job.saved||Date.now()-job.saved>800){save();job.saved=Date.now();}
}
function finished(job,entry){
    if(!ready)return;
    monitors.finished(job,entry);
    ++revision;
    result(job.project,entry);
    schedule();
    wake({jobEnd:job.id,action:entry.action,failed:entry.failed||undefined,interrupted:entry.interrupted||undefined,result:entry.result});
}
async function interrupt(pause=false,cancel=false){
    if(stopPending)return;
    ++revision;stopPending=true;alerts.clear();
    monitors.reset();ears.reset();
    mind.interrupt();voice?.interrupt();
    const g=current();
    if(g?.running)result(g,{action:g.running,checkpoint:g.progress,interrupted:true,result:'Interrupted. Check the actual work before continuing.'});
    if(cancel){if(life.request)life.request=null;else life.independent=null;}
    life.paused=pause;
    save();
    try{await motor.stop();}finally{stopPending=false;schedule(750);}
}
let monitors,ears;
function poll(){
    if(!ready||life.paused||stopPending||!agent.bot?.entity)return;
    for(const event of locations.changes())wake(event);
    void think().catch(e=>console.error('Player tick:',e.message));
}
function directSpeech({text,channel,player:listener},turn){
    // Voice is always positional. The listener anchors the server's range check.
    const ctx=turn.scope;
    const mode=channel??ctx?.mode;
    const user=listener||ctx?.user;
    if(mode!=='chat'&&mode!=='voice')throw Error('Choose voice or chat.');
    if(!deliver(user,mode,text,ctx?.audioAt))throw Error('Speech unavailable. Check audience, range or message.');
    if(ctx&&!turn.spoken)console.log('CEM_FIRST_REPLY',mode,'request_to_say_ms='+(Date.now()-ctx.at));
    turn.spoken=text;
    return {delivered:true};
}
let library;
function setGoal(title,turn){
    const goal=String(title||'').trim().slice(0,320);
    if(!goal)throw Error('Specify the objective');
    let g=current();
    if(!g){
        g={goal,attempts:[]};
        if(turn.scope){g.user=turn.scope.user;life.request=g;}
        else life.independent=g;
    }else g.goal=goal;
    save();
    return {goal};
}
async function effect(name,args,turn){
    if(!ready||stopPending||turn.abort.signal.aborted)throw Error('Event ended.');
    const ctx=turn.scope;
    if(ctx&&!here(ctx.user))throw Error('Speaker left the game');
    if(name==='say')return directSpeech(args,turn);
    if(life.paused)throw Error('Paused by host. Only the host can resume.');
    if(name==='react'||name==='unwatch'||name==='on_event'){
        const stopped=motor.get()?.reaction===args.name;
        const status=name==='on_event'?monitors.subscribe(args):name==='react'?monitors.bind(args):monitors.remove(args.name);
        if(stopped)await motor.stop();
        alerts.removeWatch(args.name);
        return status;
    }
    if(name==='watch'||name==='watch_skill')
        return monitors.install(name==='watch_skill'?{...args,kind:'skill'}:args);
    if(name==='project')return setGoal(args.goal,turn);
    if(name==='cancel_job'){
        const running=motor.get();
        if(!running||running.id!==args.id)throw Error('Check the active job ID first');
        result(running.project,{action:running.label,checkpoint:running.checkpoint,interrupted:true,result:'Cancelled.'});
        await motor.stop();schedule();return {cancelled:args.id};
    }
    if(name==='checkpoint'){
        const g=current();
        if(!g)throw Error('No active project');
        const closing=['done','blocked'].includes(args.state);
        if(closing&&motor.get()?.project===g)throw Error('A body job for this project is still in progress');
        g.note=String(args.note||'').trim().slice(0,700);
        if(closing){
            life.memories.push({goal:g.goal,result:args.state,fact:g.note});life.memories=life.memories.slice(-12);
            if(g===life.request)life.request=null;else life.independent=null;
            console.log('CEM_TASK_END',args.state);
        }
        save();return {recorded:true};
    }
    if(!['navigate','approach','run_script','run_skill'].includes(name))throw Error('Unknown effect');
    if(motor.get()||!agent.isIdle())throw Error('Body busy. Use job to check progress.');
    const g=current();
    let d={action:'navigate',params:args};
    if(name==='approach'){
        const track=()=>locations.position(args.player);
        const p=track();
        if(!p)throw Error('Player location unavailable in this dimension');
        d={action:'navigate',params:{...p,radius:args.radius},friend:args.player,track};
    }
    if(name==='run_script')d={action:'run',params:{code:args.code,prompt:args.purpose}};
    if(name==='run_skill'){
        const saved=library.read(args.name);if(!saved?.code)throw Error('Unknown skill');
        const input=JSON.parse(args.args_json||'{}');
        if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Expected an object for skill arguments');
        d={action:'run',params:{code:saved.code,prompt:saved.label,args:input}};
    }
    const id=motor.start(d,ctx?.user||g?.user||player,g);
    return {id,running:true};
}
async function think(){
    const incoming=alerts.pending();
    if(!ready||thinking||stopPending||life.paused||conversations||Date.now()<next||agent.bot.isSleeping||
       (!current()&&!config.autonomous&&!incoming.length)||(!motor.get()&&!agent.isIdle()&&!incoming.length)||!agent.bot.entity||agent.bot.health<=0)return;
    const stamp=revision;
    thinking=true;
    try{
        schedule();
        await mind.decide('planner',{});
        errors=0;
    }catch(e){
        if(stamp===revision){console.error(self+' planner:',e.message);schedule(Math.min(180000,6000*2**Math.min(errors++,5)));}
    }finally{thinking=false;}
}
agent.handleMessage=async function(user,text,spoken=false,audioAt){
    if(!ready||!here(user)||!text?.trim()||(!config.shared&&user!==player))return;
    const mode=spoken===true?'voice':'chat';
    text=spoken?spokenName(text.trim(),config.bot,agent.bot.players):text.trim();
    // Treat other companions as observations, never as host controls.
    if(companions.includes(user)){
        if(!life.paused&&!stopPending)wake(spoken?{voiceFrom:user,text}:{chatFrom:user,text});
        return;
    }
    const owner=user===player;
    if(/^!stop(?:\(\))?$/i.test(text)||spoken&&spokenStop.test(text)){
        if(owner||life.request?.user===user){
            await interrupt(owner,!owner);
            deliver(user,mode,'Stopped.');
        }
        return;
    }
    if(owner&&/^!cancel$/i.test(text)){
        await interrupt(false,true);deliver(user,mode,'Cancelled that job.');return;
    }
    if(owner&&/^!resume$/i.test(text)){
        life.paused=false;save();next=Date.now();
        deliver(user,mode,"I'm back on it.");return;
    }
    const custom=!spoken&&/^!newAction(?:\s+(.+)|\(\s*["']?(.+?)["']?\s*\))$/i.exec(text);
    if(custom)text='Use a custom game script for this request: '+(custom[1]||custom[2]);
    const ctx={user,mode,audioAt,at:Date.now()};
    conversations++;
    try{
        await mind.decide('conversation',{speaker:user,channel:mode,message:text,...(life.paused?{paused:true}:{})},ctx);
    }catch(e){console.error(self+' conversation:',e.message);}
    finally{conversations--;}
};

agent.startEvents=function(){
    const senses=installPerception(this.bot,dir,{allow_xray:process.env.CEM_ALLOW_XRAY==='true'}),restore=guardPlacement(this.bot);
    gesture=speakingLook(this.bot,null,()=>!ready||stopPending||life.paused||motor.get()!=null||!agent.isIdle());
    // Editable reactions handle combat and pickups. Keep environmental rescue available.
    for(const mode of ['self_defense','aggression','hunting','cowardice','idle_staring','item_collecting','torch_placing','door_closing','elbow_room'])
        this.bot.modes?.setOn(mode,false);
    library=skillBook(dir);
    if(fresh&&!life.watches){
        life.watches=starterReactions(library);
        save();
    }
    locations=this.bot.playerLocations=roster(this.bot);
    motor=body(agent,library,changed,finished);
    monitors=watchManager({bot:this.bot,life,current,library,save,wake,available:()=>ready&&!stopPending,onReaction(binding,event,valid){
        const allowed=()=>ready&&!stopPending&&valid();
        return motor.react(binding,event,allowed,player,job=>{
            result(job.project,{action:job.label,id:job.id,interrupted:true,checkpoint:job.checkpoint,
                result:'Interrupted by '+event.watch+'. Inspect before continuing.'});
            wake({jobEnd:job.id,interrupted:true,watchName:event.watch,checkpoint:job.checkpoint});
        });
    }});
    ears=hearing(this.bot,{alarm:wake,enabled:()=>ready&&!stopPending&&!life.paused&&!this.bot.isSleeping&&this.bot.health>0});
    const announce=text=>{
        if(!text?.trim()||text.length>180)throw Error('Use a short announcement.');
        return !Object.keys(this.bot.players).some(here)||!!deliver(null,'chat',text);
    };
    mind=createMind({companions,announce,dir,bot:this.bot,job:jobState,skills:library,effect,watches:monitors,hearing:ears,alerts});
    this.bot.on('death',()=>{if(ready)wake('You died.');});
    this.bot.on('wake',()=>{if(ready)wake('Woke up.');});
    for(const g of [life.request,life.independent]){
        if(g?.running)result(g,{action:g.running,result:'Interrupted by reconnect. Inspect actual progress before continuing.',checkpoint:g.progress,interrupted:true});
    }
    const subscriptions=monitors.list().map(w=>({name:w.name,event:w.event??w.kind,skill:w.reaction?.skill,policy:w.reaction?.policy??'notify'}));
    wake({subscriptions,resumed:current()?.goal,note:current()?.note||undefined});
    ready=true;schedule();
    console.log(self+' joined the world. Connecting to Codex...');
    void mind.start().then(()=>console.log(self+' is ready.',life.paused?'Paused. Use !resume in chat.':'')).catch(e=>{
        console.error(self+' could not start Codex.',e.message);
        this.bot.quit();
    });
    const loop=setInterval(poll,350);
    const sensing=setInterval(()=>{if(ready&&!stopPending){monitors.tick();ears.tick();}},175);
    let closing;
    const shutdown=()=>{
        if(closing)return closing;
        ready=false;++revision;clearInterval(loop);clearInterval(sensing);monitors.close();ears.close();voice?.close();gesture.close();restore();senses.close();
        return closing=mind.close();
    };
    this.bot.once('end',shutdown);
    if(process.send)process.on('message',async m=>{
        if(m!=='shutdown')return;
        await shutdown();this.bot.quit();process.exit(0);
    });
};
