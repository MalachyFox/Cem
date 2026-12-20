import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..');
process.chdir(root);
const pick=(dir,re)=>fs.readdirSync(dir).filter(n=>re.test(n)).map(n=>dir+'/'+n);
const lists={
    'Server': ['server/Cem Server.cmd','server/start.sh','server/java.json','server/mods.json','server/launch.mjs',
        'server/instance.mjs','server/components.mjs','server/download.mjs','server/dist/CemVoice.jar','server/dist/PublicGate.jar',
        'server/dist/CompanionGate.jar',...pick('server/src',/\.java$|^fabric\.mod\.json$/)],
    'Host-Windows':['THIRD-PARTY-LICENSES.md','client/Cem.cmd','client/setup.cmd','client/Cem.md','client/launch.mjs','client/download.mjs',
        'client/options.mjs','client/voice-install.mjs','client/game/LICENSE','client/game/agent.js','client/game/settings.js',
        'client/game/package.json','client/game/package-lock.json','client/game/voice/package.json','client/game/voice/package-lock.json',
        'client/game/voice/preferences.json','client/game/voice/src/Listen.cs','client/game/voice/src/Speak.cs',
        ...pick('client/player',/^(?!.*\.test\.mjs|checks\.mjs).+\.[cm]js$/),...pick('client/game/voice',/\.[cm]js$/),
        ...pick('client/game/patches',/\.patch$/),
        ...['agent','agent/library','utils','models'].flatMap(d=>pick('client/game/src/'+d,/\.js$/))]
};
fs.mkdirSync('work',{recursive:true});
const stage=fs.mkdtempSync(path.resolve('work/release-'));
fs.mkdirSync('outputs',{recursive:true});
const sums=[];
for(const [name,files] of Object.entries(lists)){
    const folder='Cem-'+name;
    const dir=path.join(stage,folder);
    for(const file of [...files,'README.md','NOTICES.md','LICENSE']){
        const target=path.join(dir,file.substring(file.indexOf('/')+1));
        fs.mkdirSync(path.dirname(target),{recursive:true});
        if(!fs.lstatSync(file).isFile())throw Error('Unexpected path '+file);
        if(file.endsWith('.jar'))fs.copyFileSync(file,target);
        else{
            let text=fs.readFileSync(file,'utf8');
            if(/-----BEGIN .*PRIVATE KEY|(?:[A-Z]:[\\/]+Users[\\/])|\.oraclecloud\.com|[a-z]+:\/\/[^/\s]+:[^/\s]+@/i.test(text))throw Error('Review private content in '+file);
            if(file.endsWith('.cmd'))text=text.replace(/\r?\n/g,'\r\n');
            if(file.endsWith('.sh'))text=text.replace(/\r\n/g,'\n');
            fs.writeFileSync(target,text);
        }
    }
    const zip=folder+'.zip';
    const out=path.resolve('outputs',zip);
    const result=spawnSync('tar.exe',['-a','-cf',out,'-C',stage,folder],{stdio:'inherit',windowsHide:true});
    if(result.status!==0)throw Error('Could not create '+zip);
    const digest=createHash('sha256').update(fs.readFileSync(out)).digest('hex');
    sums.push(digest+'  '+zip);
    console.log(zip,files.length+3,'files',fs.statSync(out).size,'bytes');
}
fs.copyFileSync('README.md','outputs/Cem-Setup.md');
fs.writeFileSync('outputs/SHA256SUMS.txt',sums.join('\n')+'\n');
console.log(stage);
