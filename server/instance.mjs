import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {components,versions} from './components.mjs';

const text=(file,data)=>fs.writeFileSync(file,data,{mode:0o600});
const json=(file,data)=>text(file,JSON.stringify(data,null,2)+'\n');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
export function companionNames(count=1){
    if(!Number.isInteger(count)||count<1||count>4)throw Error('Choose 1 to 4 companions.');
    return Array.from({length:count},(_,i)=>i?'Cem'+(i+1):'Cem');
}
export function cemId(name='Cem'){
    // Minecraft's standard name-based UUID for the internal player.
    const b=createHash('md5').update('OfflinePlayer:'+name).digest();
    b[6]=(b[6]&15)|48;b[8]=(b[8]&63)|128;
    return b.toString('hex').replace(/^(........)(....)(....)(....)(.*)$/,'$1-$2-$3-$4-$5');
}
function velocityConfig(address,publicSide,gamePort,version,count=1){
    return [
        'config-version = "'+(version==='26.4.1'?'2.9':'2.8')+'"', 'bind = "'+address+'"','motd = "Minecraft with Cem"',
        'show-max-players = '+(publicSide?20:count),'online-mode = '+publicSide,
        'force-key-authentication = true','player-info-forwarding-mode = "MODERN"',
        'forwarding-secret-file = "../forwarding.secret"','enable-player-address-logging = false',
        '[servers]','world = "127.0.0.1:'+gamePort+'"','try = ["world"]','[forced-hosts]',
        '[advanced]','login-ratelimit = '+(publicSide?1500:0),'[query]','enabled = false',''
    ].join('\n');
}
export function config({version,voice=true,network=false,port=25565,companions=1}){
    companionNames(companions);
    if(!versions.includes(version)||![true,false].includes(voice)||![true,false].includes(network)||
        !Number.isInteger(port)||port<1024||port>65535||[45916,45918,45919,45921,45922,45923].includes(port))throw Error('Invalid server settings.');
    return {version,voice,network,port,companions};
}
export async function prepare(dir,options){
    const opt=config(options);
    const marker=path.join(dir,'instance.json');
    if(!fs.existsSync(marker)){
        if(fs.existsSync(dir)&&fs.readdirSync(dir).length)throw Error('Choose an empty folder for Cem. Existing server files will not be overwritten.');
        fs.mkdirSync(dir,{recursive:true,mode:0o700});
        json(marker,{schema:1,...opt,id:randomUUID()});
    }
    const instance=read(marker);
    if(instance.schema!==1||JSON.stringify(config(instance))!==JSON.stringify(opt))throw Error('Use a fresh installation for a different configuration.');
    await components(dir,opt.version,opt.voice);
    return instance;
}
export function configure(dir){
    const f=(...parts)=>path.join(dir,...parts);
    const instance=read(f('instance.json'));
    const {version,voice,network,port,companions}=config(instance);
    const names=companionNames(companions);
    const host=network?'0.0.0.0':'127.0.0.1';
    for(const sub of ['game/config/voicechat','game/mods','npc/plugins','public/plugins'])fs.mkdirSync(f(sub),{recursive:true});
    if(!fs.existsSync(f('forwarding.secret')))text(f('forwarding.secret'),randomBytes(32).toString('hex'));
    const secret=fs.readFileSync(f('forwarding.secret'),'utf8').trim();
    if(!/^[a-f0-9]{64}$/.test(secret))throw Error('Invalid forwarding secret.');
    if(!fs.existsSync(f('Host.cem')))json(f('Host.cem'),{schema:1,id:instance.id,version,companions,
        link:randomBytes(24).toString('hex'),voiceKey:voice?randomBytes(32).toString('hex'):null});
    const pair=read(f('Host.cem'));
    if(pair.id!==instance.id||pair.version!==version||!/^[0-9a-f]{48}$/.test(pair.link)||
        (voice?!/^[0-9a-f]{64}$/.test(pair.voiceKey):pair.voiceKey!==null))throw Error('Invalid host pairing file.');
    if(pair.companions!==companions){
        pair.companions=companions;
        json(f('Host.cem'),pair);
    }
    const copy=(name,to)=>fs.copyFileSync(path.join(import.meta.dirname,'dist',name+'.jar'),f(to,name+'.jar'));
    copy('CompanionGate','npc/plugins');copy('PublicGate','public/plugins');
    text(f('game/config/FabricProxy-Lite.toml'),'secret = "'+secret+'"\n');
    text(f('npc/velocity.toml'),velocityConfig('127.0.0.1:45919',false,45916,version,companions));
    text(f('public/velocity.toml'),velocityConfig(host+':'+port,true,45916,version));
    if(voice){
        copy('CemVoice','game/mods');
        text(f('game/config/voicechat/voicechat-server.properties'),['port='+port,'bind_address='+host,'max_voice_distance=24.0','whisper_distance=8.0',''].join('\n'));
    }
    // This is a dedicated managed backend. Existing installations are never edited.
    const prop=f('game/server.properties');
    const own={'server-ip':'127.0.0.1','server-port':'45916','online-mode':'false','enforce-secure-profile':'false',
        'enable-rcon':'false','enable-query':'false','management-server-enabled':'false','white-list':'true'};
    const old=fs.existsSync(prop)?fs.readFileSync(prop,'utf8'):'difficulty=hard\nview-distance=8\nsimulation-distance=6\n';
    const retained=old.split(/\r?\n/).filter(line=>line.trim()&&!Object.hasOwn(own,line.trim().split(/[=:\s]/)[0]));
    text(prop,retained.concat(Object.entries(own).map(([k,v])=>k+'='+v),'').join('\n'));
    const list=f('game/whitelist.json');
    const players=fs.existsSync(list)?read(list):[];
    const retainedPlayers=players.filter(p=>!companionNames(4).some(n=>p.uuid===cemId(n)&&!names.includes(n)));
    for(const name of names){
        if(!retainedPlayers.some(p=>p.uuid===cemId(name)))retainedPlayers.push({uuid:cemId(name),name});
    }
    if(JSON.stringify(retainedPlayers)!==JSON.stringify(players))json(list,retainedPlayers);
    return {pair,host,port};
}
async function checkPort(port,host){
    await new Promise((resolve,reject)=>{
        const socket=createServer();
        socket.once('error',e=>reject(Error('Port '+port+' is unavailable ('+e.code+'). Check for reserved ports or another instance.')));
        socket.listen(port,host,()=>socket.close(resolve));
    });
}
export async function start(dir,java,log=console.log){
    if(!/^eula=true\s*$/m.test(fs.readFileSync(path.join(dir,'game','eula.txt'),'utf8')))throw Error('Read the Minecraft EULA before starting.');
    const opt=config(read(path.join(dir,'instance.json')));
    for(const port of [45916,45918,45919,...(opt.voice?[45921,45922,45923].slice(0,opt.companions-1):[]),opt.port])await checkPort(port,port===opt.port&&opt.network?'0.0.0.0':'127.0.0.1');
    const {pair,host,port}=configure(dir);
    const children=new Map();
    let stopping;
    function command(name,s){
        const p=children.get(name);
        if(p?.stdin.writable)p.stdin.write(s+'\n');
    }
    function stop(){
        return stopping??=Promise.all([...children].map(async([name,p])=>{
            if(p.exitCode!==null||p.signalCode!==null)return;
            command(name,name==='game'?'stop':'shutdown');
            const timer=setTimeout(()=>p.kill(),30000);
            await new Promise(resolve=>p.once('close',resolve));clearTimeout(timer);
        }));
    }
    let finish;
    const done=new Promise(resolve=>{finish=resolve;});
    function launch(name,extra,ready){
        return new Promise((resolve,reject)=>{
            const game=name==='game';
            const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/TOKEN|API_KEY|^CODEX_|^OPENAI_|^CEM_|^NODE_OPTIONS/i.test(k)));
            const p=spawn(java,['-Xmx'+(game?'2400M':'384M'),'-Djava.awt.headless=true','-jar',...(game?['fabric.jar','nogui']:['../velocity.jar'])],
                {cwd:path.join(dir,name),env:{...env,...extra},windowsHide:true,stdio:['pipe','pipe','pipe']});
            children.set(name,p);
            let tail='';
            const timer=setTimeout(()=>reject(Error(name+' did not become ready in time. Check its logs.')),300000);
            const receive=chunk=>{
                tail=(tail+chunk).slice(-12000);
                log('['+name+'] '+String(chunk).trimEnd());
                if(game&&opt.voice&&tail.includes('Voice chat server started at')&&!tail.includes('cemvoice')&&!tail.includes('CemVoice] Listening')){
                    clearTimeout(timer);reject(Error('The Cem Voice plugin did not load.'));return;
                }
                if(ready(tail)){clearTimeout(timer);resolve();}
            };
            p.stdin.on('error',()=>{});p.stdout.on('data',receive);p.stderr.on('data',receive);
            p.once('error',e=>{clearTimeout(timer);reject(e);});
            p.once('close',code=>{
                clearTimeout(timer);children.delete(name);
                reject(Error(name+' exited during startup ('+code+').'));
                if(!stopping){log(name+' exited. Closing the other components.');void stop();}
                if(!children.size)finish(code);
            });
        });
    }
    try{
        await launch('game',pair.voiceKey?{CEM_COUNT:String(opt.companions),CEM_VOICE_KEY:pair.voiceKey,CEM_VOICE_PORT:'45918'}:{},s=>s.includes('Done (')&&(!pair.voiceKey||s.includes('[CemVoice] Listening on 127.0.0.1:45918')));
        await launch('npc',{CEM_COUNT:String(opt.companions),CEM_LINK:pair.link},s=>s.includes('Loaded plugin cemcompaniongate')&&s.includes('Listening on'));
        await launch('public',{CEM_COUNT:String(opt.companions),CEM_VOICE:String(!!pair.voiceKey)},s=>s.includes('Loaded plugin cempublicgate')&&s.includes('Listening on'));
        return {done,stop,host,port,send:s=>command('game',s)};
    }catch(e){await stop();throw e;}
}
