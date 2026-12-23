import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
export function findCodex(){
    const cmd='(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation';
    const folder=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],
        {windowsHide:true,encoding:'utf8',timeout:12000}).stdout?.trim();
    const app=folder&&path.join(folder,'app','resources','codex.exe');
    if(app&&fs.existsSync(app))return app;
    const where=spawnSync('where.exe',['codex.exe'],{windowsHide:true,encoding:'utf8'}).stdout?.trim().split(/\r?\n/)[0];
    if(where&&fs.existsSync(where))return where;
    throw Error('Install Codex for Windows, sign in with ChatGPT, then open Cem again. https://openai.com/codex/');
}
export function codexEnvironment(source=process.env){
    return Object.fromEntries(Object.entries(source).filter(([k])=>
        !/API_KEY|TOKEN|PASSWORD|SECRET|^CODEX_|^OPENAI_|^AZURE_|^ANTHROPIC_|^NODE_OPTIONS|^CEM_/i.test(k)));
}
export function loginOK(code,output){
    return code===0&&/^logged in using chatgpt\b/im.test(output)&&!/using an? api key/i.test(output);
}
export function verifyLogin(exe,cwd){
    const {status,stdout,stderr}=spawnSync(exe,['login','status'],{cwd,env:codexEnvironment(),windowsHide:true,encoding:'utf8',timeout:20000});
    if(!loginOK(status,stdout+'\n'+stderr))throw Error('Open Codex and sign in with ChatGPT, then start Cem again. Cem requires a ChatGPT sign-in with Codex access.');
}
export function selectModel(models,preferred){
    const visible=models.filter(m=>!m.hidden&&typeof m.model==='string');
    const chosen=visible.find(m=>m.model===preferred)??visible.find(m=>m.isDefault)??visible[0];
    if(!chosen)throw Error('This ChatGPT account has no available Codex models.');
    const levels=chosen.supportedReasoningEfforts?.map(x=>x.reasoningEffort);
    return {model:chosen.model,effort:levels?.includes('medium')?'medium':levels?.length&&!levels.includes('low')?chosen.defaultReasoningEffort:'low'};
}
