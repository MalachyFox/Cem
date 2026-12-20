import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn,spawnSync,fork} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {createInterface} from 'node:readline/promises';
import {findCodex,verifyLogin,codexEnvironment} from './player/account.mjs';
import {preferences,pairing,gameEnv} from './options.mjs';
import {installVoice} from './voice-install.mjs';

process.chdir(import.meta.dirname);
const local=path.resolve('.cem'),settings=path.join(local,'host.json');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
function dependencies(cwd,patch){
    const npm=path.resolve(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
    if(!fs.existsSync(npm))throw Error('Please open Cem.cmd to set up the portable runtime.');
    for(const args of [[npm,'ci','--no-fund','--no-audit','--ignore-scripts'],...(patch?[['node_modules/patch-package/index.js','--error-on-fail']]:[])]){
        const result=spawnSync(process.execPath,args,{cwd,env:{...codexEnvironment(),npm_config_cache:path.join(local,'npm')},stdio:'inherit',windowsHide:true});
        if(result.status!==0)throw Error('Could not install '+cwd+'. Check your connection and rerun setup.cmd.');
    }
}
async function configure(previous){
    const rl=createInterface({input:process.stdin,output:process.stdout});
    const ask=async(question,def='')=>(await rl.question(question+(def?' ['+def+']':'')+'  ')).trim()||def;
    let result;
    try{
        let pair=previous?.pair;
        if(fs.existsSync('Host.cem'))pair=pairing(read('Host.cem'));
        if(!pair||previous&&/^y(es)?$/i.test(await ask('Choose a different pairing file?','n'))){
            const file=(await ask('Drop the server’s private data/Host.cem file here and press Enter')).replace(/^"(.*)"$/,'$1');
            if(!file||!fs.existsSync(file))throw Error('Copy Host.cem next to Cem.cmd or drag it into the setup window.');
            pair=pairing(read(file));
        }
        console.log('Server version  '+pair.version);
        const player=await ask('Your Minecraft Java name',previous?.player);
        const remote=await ask('SSH alias or user@host for a remote server. Press Enter for this PC');
        let speech='off';
        if(pair.voiceKey){
            console.log('\n1   George and local CPU Whisper    ~510 MB\n2   George and NVIDIA GPU Whisper    ~2.9 GB\n3   Text only');
            speech=({'1':'cpu','2':'cuda','3':'off'})[await ask('Voice module','1')];
        }
        result=preferences({pair,player,remote,speech});
        console.log('\nCem plays continuously and uses this account’s Codex allowance, even between conversations.');
        console.log('Game observations and chat go to Codex. Voice recognition runs here. Transcripts also go to Codex.');
        console.log('Tell players before they join. Keep the host window open while Cem plays.');
        if(!/^y(es)?$/i.test(await ask('Install these components?','n')))return null;
    }finally{rl.close();}
    dependencies('game',true);
    if(result.speech!=='off'){
        dependencies('game/voice',false);
        process.env.CEM_SPEECH=result.speech;
        await installVoice(result.speech);
    }
    fs.writeFileSync(settings,JSON.stringify(result,null,2),{mode:0o600});
    return result;
}
async function reachable(port){
    return await new Promise(resolve=>{
        const s=net.connect({host:'127.0.0.1',port:Number(port)});
        function done(ok){s.destroy();resolve(ok);}
        s.setTimeout(1200,()=>done(false));s.once('error',()=>done(false));s.once('connect',()=>done(true));
    });
}
async function play(conf,exe){
    const data=path.join(local,'worlds',conf.pair.id);
    const env=gameEnv(conf,exe,data);
    const ports=[[env.CEM_MC_PORT,55919],...(conf.speech!=='off'?[[env.CEM_VOICE_PORT,55918]]:[])];
    let ssh,child,closing=false;
    const stop=()=>{
        if(closing)return;
        closing=true;
        if(child?.connected){child.send('shutdown');setTimeout(()=>child.kill(),5500).unref();}
        else ssh?.kill();
    };
    process.on('SIGINT',stop);process.on('SIGTERM',stop);
    try{
        if(conf.remote){
            for(const [port] of ports)if(await reachable(port))throw Error('Local tunnel port '+port+' is busy. Close any other Cem host first.');
            const args=['-N','-T','-o','ExitOnForwardFailure=yes','-o','ServerAliveInterval=20','-o','ServerAliveCountMax=3',
                ...ports.flatMap(([local,target])=>['-L','127.0.0.1:'+local+':127.0.0.1:'+target]),conf.remote];
            ssh=spawn('ssh.exe',args,{stdio:'inherit',windowsHide:true,env:codexEnvironment()});
            let failure;
            ssh.on('error',e=>{failure=e;stop();});
            ssh.once('exit',()=>{if(!closing){console.warn('SSH connection closed.');stop();}});
            for(let i=0;i<450&&!closing&&!await reachable(env.CEM_MC_PORT);i++)await sleep(300);
            if(failure||closing)throw Error('SSH could not reach the server. Check Windows OpenSSH and your SSH alias.');
        }
        if(closing)return;
        for(const [port] of ports)if(!await reachable(port))throw Error('The server is not ready. Start Cem Server and check the pairing file.');
        fs.mkdirSync(data,{recursive:true});
        console.log('\nStarting Cem on Java '+conf.pair.version+' with '+(conf.speech==='off'?'text chat':'local voice')+'.\nPress Ctrl+C here to disconnect Cem. The server will keep running.\n');
        child=fork('./player/player.mjs',[],{env:{...codexEnvironment(),...env},windowsHide:true,stdio:['ignore','inherit','inherit','ipc']});
        const [code]=await once(child,'exit');
        if(code&&!closing)throw Error('Cem exited. Check the messages above.');
    }finally{closing=true;ssh?.kill();}
}
async function main(){
    fs.mkdirSync(local,{recursive:true});
    console.log('\nCem   /   Windows host\n');
    const exe=findCodex();
    verifyLogin(exe,local);
    console.log('Signed in to Codex with ChatGPT.');
    const previous=fs.existsSync(settings)?preferences(read(settings)):null;
    if(process.argv.includes('--check')){
        console.log(previous?'Paired with Java '+previous.pair.version:'Ready for pairing.');
        return;
    }
    const setup=process.argv.includes('--setup');
    const conf=(!previous||setup)?await configure(previous):previous;
    if(conf&&!setup)await play(conf,exe);
    else if(conf)console.log('Ready. Start Cem.cmd to play.');
}
main().catch(e=>{console.error('\nCem could not start.',e.message,e.cause?.message??'');process.exitCode=1;});
