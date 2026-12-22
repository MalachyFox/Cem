// Minecraft mechanics only. All decisions and conversation go through the Cem thread.
import {namesFor} from '../options.mjs';
import {initBot, useVersion} from './src/utils/mcdata.js';
import {watchAggro} from './src/agent/library/mobs.js';
import {installReflexes} from './src/agent/reflexes.js';
import {initModes} from './src/agent/modes.js';
import {ActionManager} from './src/agent/action_manager.js';
import {setSettings} from './src/agent/settings.js';

export function connect(version, port, name='Cem') {
    if(!namesFor(4).includes(name))throw Error('Invalid companion name');
    setSettings({host:'127.0.0.1',port,auth:'offline',minecraft_version:version,
        bot_view_distance:8,narrate_behavior:false});
    useVersion(version);
    const bot=initBot(name);
    const agent={
        name,bot,
        prompter:{getInitModes:()=>null},self_prompter:{isActive:()=>false},
        history:{add:(_,s)=>console.warn(s)},
        isIdle(){return !this.actions.executing&&!this.actions.waiting;},
        cleanKill(message){console.error(message);bot.quit();},
        clearBotLogs(){bot.output='';bot.interrupt_code=false;},
        requestInterrupt(){
            bot.interrupt_code=true;
            bot.stopDigging();bot.collectBlock.cancelTask();bot.pathfinder.stop();bot.pvp.stop();
        }
    };
    agent.actions=new ActionManager(agent);
    agent.clearBotLogs();
    watchAggro(bot);installReflexes(bot);initModes(agent);
    bot.on('error',e=>console.error('Minecraft connection failed.',e.message));
    bot.on('kicked',reason=>console.error('Disconnected from server.',String(reason).slice(0,300)));
    const timeout=setTimeout(()=>{console.error('Timed out joining the world.');bot.end();},90000);
    bot.once('spawn',()=>{
        clearTimeout(timeout);
        let hp=bot.health,updating=false;
        bot.lastDamageTime=0;
        bot.on('health',()=>{if(bot.health<hp)bot.lastDamageTime=Date.now();hp=bot.health;});
        bot.on('chat',(name,message,kind)=>{
            if(kind==='chat.type.admin'||name===agent.name)return;
            void agent.handleMessage(name,message).catch(e=>console.warn(e.message));
        });
        agent.startEvents();
        const loop=setInterval(async()=>{
            if(updating||!bot.entity||bot.health<=0)return;
            updating=true;
            try{await bot.modes.update();}catch(e){console.warn('Movement update failed.',e.message);}
            finally{updating=false;}
        },300);
        bot.once('end',()=>clearInterval(loop));
    });
    bot.once('end',()=>{clearTimeout(timeout);console.log(name+' disconnected.');});
    return agent;
}
