import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {configure,config,prepare,cemId} from '../server/instance.mjs';
import {loginOK,codexEnvironment,selectModel} from '../client/player/account.mjs';
import {preferences,gameEnv} from '../client/options.mjs';
import {versions} from '../server/components.mjs';
import {assets} from '../client/voice-install.mjs';
const instance=(t,opts)=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cem-test-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    if(opts)fs.writeFileSync(path.join(dir,'instance.json'),JSON.stringify({schema:1,id:randomUUID(),...config(opts)}));
    return dir;
};
test('only successful Codex ChatGPT login is accepted',()=>{
    assert(loginOK(0,'Logged in using ChatGPT\n'));
    for(const s of ['Not logged in','Logged in using an API key','OpenAI token','Signed in with local model'])assert(!loginOK(0,s));
    assert(!loginOK(1,'Logged in using ChatGPT'));
    assert.deepEqual(codexEnvironment({PATH:'bin',CEM_VOICE_KEY:'secret',OPENAI_API_KEY:'secret',CODEX_HOME:'x',CEM_LINK:'x',NODE_OPTIONS:'x'}),{PATH:'bin'});
});
test('choose an accessible Codex model with the advertised reasoning settings',()=>{
    const list=[{model:'b',isDefault:true},{model:'a',defaultReasoningEffort:'medium',supportedReasoningEfforts:[{reasoningEffort:'medium'}]}];
    assert.deepEqual(selectModel(list,'a'),{model:'a',effort:'medium'});
    const levels=['low','medium','high'].map(reasoningEffort=>({reasoningEffort}));
    assert.deepEqual(selectModel([{model:'c',supportedReasoningEfforts:levels,defaultReasoningEffort:'low'}],'c'),{model:'c',effort:'medium'});
    assert.deepEqual(selectModel(list,'absent'),{model:'b',effort:'low'});
    assert.throws(()=>selectModel([],'a'));
});
for(const version of versions)for(const voice of [true,false])test(version+' pairs with '+(voice?'voice':'text')+' and reserves the NPC',t=>{
    const dir=instance(t,{version,voice,network:true});
    const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
    const {pair}=configure(dir);
    assert.equal(JSON.parse(read('game/whitelist.json'))[0].uuid,cemId());
    assert.match(read('public/velocity.toml'),/^online-mode = true$/m);
    assert.match(read('npc/velocity.toml'),/^bind = "127.0.0.1:45919"$/m);
    assert.match(read('game/server.properties'),/^server-ip=127.0.0.1$/m);
    assert.match(read('game/server.properties'),/^white-list=true$/m);
    assert.equal(fs.existsSync(path.join(dir,'game/mods/CemVoice.jar')),voice);
    const user={pair,player:'TestHost',remote:'',speech:voice?'cuda':'off'};
    const env=gameEnv(user,'codex.exe','worlds');
    assert.equal(env.CEM_PROTOCOL,version==='1.21.10'?'1.21.9':'26.1');
    assert.equal(env.CEM_MC_PORT,'45919');
    assert.equal(!!env.CEM_VOICE_KEY,voice);
    assert.equal(gameEnv({...user,remote:'user@host'},'codex.exe','worlds').CEM_MC_PORT,'45917');
    for(const remote of ['-oProxyCommand','ssh user@host','a && b','a\nx'])assert.throws(()=>preferences({...user,remote}));
    assert.throws(()=>preferences({...user,pair:{...pair,id:'../outside'}}));
    assert.throws(()=>preferences({...user,player:'CEM'}));
    assert.throws(()=>preferences({...user,pair:{...pair,version:'auto'}}));
    fs.appendFileSync(path.join(dir,'game/server.properties'),'difficulty=easy\nserver-ip=0.0.0.0\n');
    const old=read('forwarding.secret');
    const before=JSON.parse(read('game/whitelist.json'));
    before.push({name:'TestHost',uuid:randomUUID()});
    fs.writeFileSync(path.join(dir,'game/whitelist.json'),JSON.stringify(before));
    assert.deepEqual(configure(dir).pair,pair);
    assert.equal(read('forwarding.secret'),old);assert(!read('Host.cem').includes(old));
    assert.deepEqual(JSON.parse(read('game/whitelist.json')),before);
    assert(!read('game/server.properties').includes('server-ip=0.0.0.0'));
    assert.match(read('game/server.properties'),/difficulty=easy/);
});
test('installation refuses to adopt an existing world',async t=>{
    const dir=instance(t);fs.writeFileSync(path.join(dir,'level.dat'),'original');
    await assert.rejects(prepare(dir,{version:'1.21.10'}),/empty/);
    assert.equal(fs.readFileSync(path.join(dir,'level.dat'),'utf8'),'original');
});
test('speech manifest pins one hash per download',()=>{
    for(const [file,url,hash] of assets){assert.match(hash,/^[a-f0-9]{64}$/);assert.match(url,/^https:\/\//);assert.equal(path.basename(file),file);}
});
test('camera produces a view without redistributing game textures',async()=>{
    const w=12,depth=12;
    const ids=new Uint16Array(w*w*depth);ids.fill(2);
    const worker=new Worker(new URL('../client/player/render.mjs',import.meta.url),{workerData:{
        ids,w,depth,palette:['air','unknown',{name:'oak_planks',shapes:[[0,0,0,1,1,1]]}],
        eye:{x:5,y:5,z:5},actors:[],yaw:0,pitch:0,daylight:true}});
    const [r]=await once(worker,'message');
    assert.equal(Buffer.from(r.png).subarray(1,4).toString(),'PNG');
    assert.equal(r.surfaces[0].name,'oak_planks');
});

test('only configured companions are reserved, with explicit opt-in to hidden scans',t=>{
    const dir=instance(t,{version:'1.21.10',voice:true,companions:2});
    const {pair}=configure(dir);
    const list=JSON.parse(fs.readFileSync(path.join(dir,'game/whitelist.json'),'utf8'));
    assert.deepEqual(list,[{name:'Cem',uuid:cemId()},{name:'Cem2',uuid:cemId('Cem2')}]);
    assert.notEqual(list[0].uuid,list[1].uuid);
    const user={pair,player:'Scout',remote:'',speech:'off'};
    const env=gameEnv(user,'codex.exe','worlds');
    assert.equal(env.CEM_COUNT,'2');
    assert.equal(env.CEM_ALLOW_XRAY,'false');
    assert.equal(gameEnv({...user,allow_xray:true},'codex.exe','worlds').CEM_ALLOW_XRAY,'true');
    assert.throws(()=>preferences({...user,allow_xray:'true'}));
    assert.throws(()=>preferences({...user,player:'cEm2'}));
    assert.equal(preferences({...user,player:'Cem3'}).player,'Cem3');
});
