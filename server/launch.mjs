import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {prepare,configure,start} from './instance.mjs';
import {download} from './download.mjs';
import runtimes from './java.json' with {type:'json'};

process.chdir(import.meta.dirname);
process.umask(0o077);
const win=process.platform==='win32';
const root=path.resolve('data');
async function java(){
    const platform=(win?'windows':process.platform)+'-'+(process.arch==='arm64'?'aarch64':process.arch);
    const entry=runtimes[platform];
    if(!entry)throw Error('Use 64-bit Windows x64 or Linux x64/ARM64.');
    const exe=path.resolve('.cem/jre/bin',win?'java.exe':'java');
    if(!fs.existsSync(exe)){
        const archive=win?'.cem/java.zip':'.cem/java.tar.gz';
        await download(entry,archive);
        fs.mkdirSync('.cem/jre',{recursive:true});
        const p=spawnSync(win?'tar.exe':'tar',['-xf',archive,'-C','.cem/jre','--strip-components','1'],{windowsHide:true,stdio:'inherit'});
        if(p.status!==0)throw Error('Could not extract Java. Install tar and retry.');
    }
    if(spawnSync(exe,['-version'],{windowsHide:true}).status!==0)throw Error('Java 25 failed to start.');
    return exe;
}
async function setup(){
    const file=path.join(root,'instance.json');
    const rl=createInterface({input:process.stdin,output:process.stdout});
    try{
        let settings;
        if(fs.existsSync(file))settings=JSON.parse(fs.readFileSync(file,'utf8'));
        else{
            console.log('\nCem   /   Server setup\n\n1   Minecraft Java 1.21.10\n2   Minecraft Java 26.4.1  (experimental, translated for Cem)\n3   Minecraft Java 26.1.2\n');
            const version=({'1':'1.21.10','2':'26.4.1','3':'26.1.2'})[(await rl.question('Version [1]  ')).trim()||'1'];
            if(!version)throw Error('Please choose 1, 2 or 3.');
            const voice=!/^n(o)?$/i.test((await rl.question('Include Simple Voice Chat for proximity speech? [Y/n]  ')).trim());
            const network=/^y(es)?$/i.test((await rl.question('Accept players from the network on port 25565? Default is this PC only. [y/N]  ')).trim());
            const companions=Number((await rl.question('How many companions should play together? Each uses a separate Codex thread (1-4) [1]  ')).trim()||'1');
            settings={version,voice,network,companions};
        }
        if(!fs.existsSync(path.join(root,'game/eula.txt'))||!/^eula=true\s*$/m.test(fs.readFileSync(path.join(root,'game/eula.txt'),'utf8'))){
            console.log('Read the Minecraft EULA at https://www.minecraft.net/eula');
            const answer=await rl.question('Type ACCEPT if you agree and have permission to run a server.  ');
            if(answer.trim()!=='ACCEPT')throw Error('The server was not started.');
        }
        const instance=await prepare(root,settings);
        fs.writeFileSync(path.join(root,'game/eula.txt'),'eula=true\n');
        configure(root);
        return instance;
    }finally{rl.close();}
}
async function main(){
    const opt=await setup();
    const exe=await java();
    console.log('\nCem server  /  Minecraft '+opt.version+'\nPrivate pairing file   '+path.join(root,'Host.cem'));
    if(process.argv.includes('--prepare'))return;
    let ready=false,stopRequested=false,server;
    const stop=()=>{stopRequested=true;if(ready)void server.stop();};
    process.on('SIGINT',stop);process.on('SIGTERM',stop);
    server=await start(root,exe,line=>{
        if(/error|exception|failed|^(\[game\] )?\[[^\]]+\] \[Server thread\/INFO\]|Done \(|Listening on/i.test(line))console.log(line);
    });
    ready=true;
    if(stopRequested){await server.stop();return;}
    console.log('\nReady  /  Java '+opt.version+'  /  '+server.host+':'+server.port);
    console.log('Players must be on the whitelist. Type whitelist add YourJavaName for each player.');
    console.log('Copy data/Host.cem privately to the PC running Cem. Keep this window open.');
    console.log('Type stop here to save and close all server components.\n');
    const consoleInput=createInterface({input:process.stdin,output:process.stdout});
    consoleInput.on('line',line=>{
        const command=line.trim().replace(/^\//,'');
        if(command==='stop')stop();else if(command)server.send(command);
    });
    await server.done;consoleInput.close();
}
main().catch(e=>{console.error('\nServer setup failed.',e.message,e.cause?.message??'');process.exitCode=1;});
