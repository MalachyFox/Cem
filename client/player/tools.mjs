import {guide} from './guide.mjs';
import {triggers} from './reflexes.mjs';
import {installScreens,mapView} from './screens.mjs';
import {starters} from './starters.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {camera} from './camera.mjs';
import {survey} from './scripts.mjs';
import {fields,readFields} from './observations.mjs';
import {sense} from './sight.mjs';

const def=(name,description,properties={})=>({name,description,inputSchema:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}});
const str={type:'string'},num={type:'number'};
const action=(name,description,params={},destructive=false)=>({...def(name,description,{event_id:str,...params}),write:true,destructive});
const criteria={kind:{type:'string',enum:['entity_near','visible_block','crosshair']},
    targets:{type:'array',items:str,minItems:1,maxItems:12},radius:{type:'number',minimum:1,maximum:24}};
const lifetime={name:str,scope:{type:'string',enum:['project','persistent','once']},reason:str};
const specs=[
    def('sense','Check now without subscribing. entity_near uses distance in any direction. visible_block tests exposed blocks in any direction, including through glass. crosshair checks the first block aimed at. Use exact registry names or hostile for hostile entities.',criteria),
    def('watches','List active watches, scope and most recent matches. No subscription changes.'),
    action('on_event','Install or replace one persistent local reaction. handler is a saved skill name (follows edits) or an async JS body using args.event. idle waits for free movement, interrupt preempts a normal or idle job. Radius is for itemsNearby only, otherwise use 8. See game_api reactions. Remove with unwatch.',{name:str,event:{type:'string',enum:triggers},handler:str,policy:{type:'string',enum:['idle','interrupt']},radius:criteria.radius},true),
    action('watch','Set or replace a local watch. Choose a name, targets and range. Fires on new encounters. Project watches last for this goal, persistent ones span goals and reconnects, once expires after a match. Reason is a reminder, never an automatic action.',{...lifetime,...criteria}),
    action('watch_skill','Run a named read-only predicate skill locally every four seconds. Return false or null until triggered, then true or compact evidence. Pinned to this version until replaced. args_json is a JSON object string. Same scopes as watch.',{...lifetime,skill:str,args_json:str}),
    action('react','Bind a saved skill to an existing watch. The pinned version runs locally on new matches with args.event.matches. idle skips a busy body, interrupt can take over a normal job, notify detaches the skill. Rebind after editing. For optional defense use an entity_near watch on hostile and bind selfDefense.',{name:str,skill:str,policy:{type:'string',enum:['idle','interrupt','notify']},args_json:str},true),
    action('unwatch','Remove a watch by name.',{name:str}),
    def('read_world','Read current facts. players gives live positions and dimensions of all online friends. Null means unavailable.',{fields:{type:'array',items:{type:'string',enum:Object.keys(fields)},minItems:1}}),
    def('game_api','Search controls by keyword or topic. Query scripts for the full JavaScript reference. Empty query lists topics and editable starter skills.',{query:str}),
    def('read_map','See the filled map currently held in your main hand, with terrain and markers.'),
    def('look','Render your first-person view now, with visible materials, center block and a view_id for visual comparison. Does not turn your head.'),
    def('compare_view','See one of your last eight views alongside a fresh view. Images are ordered earlier, then current. Pass a view_id returned by look.',{view_id:str}),
    def('survey','Read-only async JS function BODY. You have world, bot and use. Return a compact value. Independent surveys can run together during movement. No movement or skills inside a survey.',{code:str}),
    def('job','Inspect the current project, running job, progress and last result immediately. Completion arrives automatically. Do not poll.'),
    def('skills','List saved scripts with id="" or get a named script by name or ID.',{id:str}),
    def('recall','Search your journal. Empty query for recent memories.',{query:str}),
    action('say','Speak near a player or send public chat. Choose the channel. player is a nearby listener for positional voice, empty for chat. Audio plays in the background.',{text:str,channel:{type:'string',enum:['voice','chat']},player:str}),
    action('compact_memory','For a due memoryBreak in shelter without a bed. Clicking an Overworld bed already compacts automatically. This announces the break when there is an audience (briefly mention needing to compact), saves a factual note on where to resume, then compacts after this turn. Stay logged in. Finish your turn immediately. Announcement up to 180 characters, note up to 240.',{announcement:str,note:str}),
    action('project','Save a goal in your own words. Optional for movement or scripts.',{goal:str}),
    action('approach','Walk to a player in this dimension, adjusting the destination until in range. Ends on arrival. Returns a background job ID.',{player:str,radius:num}),
    action('navigate','Default for walking to a destination. Choose absolute x,y,z at foot level and radius 0..16 (usually 2). Remembered and offscreen targets are valid. Returns a background job ID and reports completion or blockage. Walks without digging or building.',{x:num,y:num,z:num,radius:num}),
    action('run_script','Start a background Minecraft job. Pass an async JavaScript function body, actual JS only. Returns job ID immediately. Use await use(name,args) inside a script to call stored skills.',{purpose:str,code:str},true),
    action('save_skill','Create or revise a reusable named JS function body, with parameters available as args. Use a stable name, describe inputs and assumptions. Old versions stay accessible by ID.',{name:str,description:str,code:str}),
    action('run_skill','Start a named skill as a background job with arguments supplied as a JSON object string, e.g. "{}".',{name:str,args_json:str},true),
    action('cancel_job','Interrupt just the named running job. Preserve goals and checkpoints. Stop before changing an incompatible route or action.',{id:str}),
    action('checkpoint','Save a project note. Use done or blocked to close the project.',{note:str,state:{type:'string',enum:['working','done','blocked']}}),
    action('remember','Create or update an in-game memory. Use fact "<forget>" to forget a key.',{key:str,fact:str})
];

export function saveState(file,obj){
    fs.writeFileSync(file+'.tmp',JSON.stringify(obj,null,2));fs.renameSync(file+'.tmp',file);
}
export function skillBook(dir){
    const file=path.join(dir,'player-skills.json');
    const items=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[];
    return {
        save(label,code,result,name=''){
            if(!code?.trim()||code.length>12000)throw Error('Provide a JS function body up to 12000 characters');
            if(name&&!/^[a-zA-Z][a-zA-Z0-9_.-]{0,60}$/.test(name))throw Error('Use a short plain skill name');
            const old=items.find(x=>(x.name||'')===name)??starters.find(x=>x.name===name);
            if(old?.code===code)return old.id;
            const id=randomUUID().slice(0,12);
            const entry={id,name,version:name?(old?.version||0)+1:1,label:label.slice(0,180),outcome:result.slice(-500),code,updated:Date.now()};
            items.unshift(entry);
            let recent=0;
            for(let i=0;i<items.length;i++)if(!items[i].name&&++recent>80)items.splice(i--,1);
            saveState(file,items);return id;
        },
        read(id){
            if(id)return items.find(x=>x.id===id||x.name===id)??starters.find(x=>x.id===id||x.name===id)??{error:'No such script'};
            const latest=new Map();
            for(const entry of [...items,...starters])if(entry.name&&!latest.has(entry.name))latest.set(entry.name,entry);
            return [...latest.values(),...items.filter(x=>!x.name).slice(0,25)].map(({id,name,version,label})=>({id,name,version,label}));
        }
    };
}
export function gameTools(bot,job,book,effect,watches,scan=survey,recall=()=>({})){
    installScreens(bot);
    const view=camera(bot);
    const pending=[],shutdown=new AbortController(),frames=new Map();
    let active=0;
    // A queue only for expensive QuickJS reads. Speech, controls, light
    // reads and the camera never join this queue.
    function drain(){
        while(active<2&&pending.length){
            const {code,signal,resolve,reject}=pending.shift();
            if(signal.aborted){reject(Error('Survey cancelled'));continue;}
            active++;
            const at=Date.now();
            Promise.resolve().then(()=>scan(bot,code,signal,book)).then(result=>{
                if(signal.aborted)throw Error('Survey cancelled');
                resolve({at,result});
            }).catch(reject).finally(()=>{active--;drain();});
        }
    }
    function read(code,turn){
        const signal=AbortSignal.any([shutdown.signal,turn.abort.signal]);
        return new Promise((resolve,reject)=>{pending.push({code,signal,resolve,reject});drain();});
    }
    function close(){
        frames.clear();
        shutdown.abort();
        for(const item of pending.splice(0))item.reject(Error('Survey cancelled'));
        view.close();
    }
    return {specs,close,async call(name,args,turn){
        const started=Date.now(),spec=specs.find(s=>s.name===name);
        turn.calls??=[];
        if(!spec||shutdown.signal.aborted||turn.abort.signal.aborted)throw Error('Event ended');
        if(spec.write&&args.event_id!==turn.id)throw Error('Stale event. Only use the latest event_id.');
        turn.calls.push(name);
        let data;
        switch(name){
            case 'sense':data={at:started,matches:sense(bot,args)};turn.inspected=Date.now();break;
            case 'watches':data=watches.list();break;
            case 'game_api':data=guide(args.query);break;
            case 'read_map':turn.inspected=Date.now();return mapView(bot);
            case 'compare_view':case 'look':{
                const previous=name==='compare_view'?frames.get(args.view_id):null;
                if(name==='compare_view'&&!previous)throw Error('View expired. Recent views: '+[...frames.keys()].join(', '));
                const frame=await view.look();
                if(turn.abort.signal.aborted||shutdown.signal.aborted)throw Error('Event ended');
                turn.inspected=Math.max(turn.inspected||0,frame.data.capturedAt);
                const view_id=randomUUID().slice(0,8);
                frames.set(view_id,frame);
                if(frames.size>8)frames.delete(frames.keys().next().value);
                const earlier=previous&&{view_id:args.view_id,capturedAt:previous.data.capturedAt,
                    position:previous.data.position,dimension:previous.data.dimension,yaw:previous.data.yaw,pitch:previous.data.pitch};
                return {png:frame.png,previousPng:previous?.png,data:{view_id,earlier,...frame.data}};
            }
            case 'read_world':data=readFields(bot,args.fields);turn.inspected=Date.now();break;
            case 'survey':
                data=await read(args.code,turn);
                // Late results describe the world at capture time. They cannot
                // verify an action that completed after the read began.
                turn.inspected=Math.max(turn.inspected||0,data.at);
                break;
            case 'job':data=job();break;
            case 'recall':data=recall(args.query);break;
            case 'skills':data=book.read(args.id);break;
            case 'save_skill':
                if(!args.name)throw Error('Provide a name');
                data={id:book.save(args.description,args.code,'Named skill, validate on use',args.name)};
                turn.acted=true;break;
            default:
                if(!spec.write)throw Error('Unknown request');
                data=await effect(name,args,turn);
                turn.acted=true;
        }
        console.log(spec.write?'CEM_EFFECT':'CEM_READ',name,Date.now()-started+'ms');
        return {data};
    }};
}
