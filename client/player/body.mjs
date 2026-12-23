import {randomUUID} from 'node:crypto';
import {runScript} from './scripts.mjs';
import {route,travel} from './navigation.mjs';

const acceptable=s=>typeof s==='string'&&s.trim().length>0;
function command(d,user,bot){
    const params=d.params||{};
    if(d.action==='navigate'){
        const target=route(params,bot);
        return {target,track:d.track,label:d.track?'Approach '+d.friend:'Navigate to '+[target.x,target.y,target.z].join(', ')};
    }
    if(['newAction','run'].includes(d.action)){
        if(!acceptable(params?.code)||params.code.length>12000)throw Error('Include a short JS body in code');
        return {label:String(params.prompt||d.goal||'Script').slice(0,155),code:params.code,args:params.args};
    }
    throw Error('Choose a valid body action. Use navigation or a game script.');
}

export function body(agent,book,onChange,onFinish){
    let active;
    const get=()=>active;
    const describe=()=>active?{id:active.id,label:active.label,reaction:active.reaction,elapsedSeconds:Math.round((Date.now()-active.start)/1000),
        checkpoint:active.checkpoint,lastEffect:String(agent.bot.output||'').slice(-340)}:null;
    async function execute(job,op,user){
        let result='',failed=false,interrupted=false;
        try{
            {
                const outcome=await agent.actions.runAction(op.target?'action:navigate':'action:newAction',async()=>{
                    if(job.cancelled)return;
                    const checkpoint=s=>{
                        if(active!==job||job.cancelled)return;
                        job.checkpoint=s;onChange(job);
                    };
                    if(op.target)await travel(agent.bot,op.target,checkpoint,op.track);
                    else await runScript(agent.bot,user,op.code,{checkpoint,book,args:op.args});
                },{timeout:op.target?15:5});
                result=outcome.message;interrupted=outcome.interrupted;failed=!outcome.success||outcome.timedout;
            }
        }catch(e){failed=true;result='Error: '+e.message;}
        if(active!==job)return;
        active=null;
        agent.actions.cancelResume();
        if(job.cancelled)return;
        result=String(result||'No output. Check actual effects.').split('Stack trace:')[0].slice(-1550);
        // Earlier warnings can describe a recovered failure. Use the action manager's execution status.
        // Whether the goal was achieved is a separate world check.
        failed=!!(failed||interrupted);
        let skill;
        if(op.code&&!failed&&!job.reaction){
            try{skill=book.save(job.label,op.code,result);}catch(e){console.error('Skill archive:',e.message);}
        }
        console.log('CEM_JOB_END',job.id,interrupted?'interrupted':failed?'check':'returned');
        onFinish(job,{action:job.label,id:job.id,result,interrupted,failed,checkpoint:job.checkpoint,skill});
    }
    function start(d,user,project){
        if(active||changing&&!d.reaction||!agent.isIdle())throw Error('Body busy');
        const op=command(d,user,agent.bot);
        const job=active={id:randomUUID().slice(0,8),label:op.label,start:Date.now(),project,reaction:d.reaction,policy:d.policy};
        onChange(job);
        console.log('CEM_JOB_START',job.id,op.cmd?.commandName||(op.target?'navigate':'newAction'));
        void execute(job,op,user).catch(e=>console.error('Job completion:',e.message));
        return job.id;
    }
    async function stop(){
        const old=active;
        if(old)old.cancelled=true;
        agent.actions.cancelResume();
        if(agent.actions.currentActionLabel?.startsWith('action:')||old&&agent.actions.waiting)await agent.actions.stop();
        if(active===old)active=null;
        if(!agent.actions.executing)agent.bot.clearControlStates();
    }
    let changing=false;
    async function react(binding,event,valid,user,onInterrupted){
        // An urgent handler can take over a background pickup, but never
        // restart a running urgent handler with every blow.
        if(changing||active?.reaction&&active.policy!=='idle'||!valid())return 'busy or expired';
        const skill=book.read(binding.version);
        if(!skill?.code)throw Error('Saved reaction unavailable');
        if(active&&binding.policy!=='interrupt'||!active&&!agent.isIdle())return 'busy';
        changing=true;
        try{
            if(active){
                const job=active;
                onInterrupted(job);
                await stop();
                if(!valid())return 'cancelled';
            }
            if(active||!agent.isIdle())return 'busy';
            const id=start({action:'run',reaction:event.watch,policy:binding.policy,params:{
                prompt:event.watch+' / '+binding.skill,code:skill.code,args:{...binding.args,event}
            }},user,null);
            return {id,skill:binding.skill};
        }finally{changing=false;}
    }
    return {get,describe,start,stop,react};
}
