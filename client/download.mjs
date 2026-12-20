import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,createWriteStream,existsSync} from 'node:fs';
import {mkdir,rename,rm} from 'node:fs/promises';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
export async function checksum(file,expected) {
    const hash=createHash(expected.length===128?'sha512':'sha256');
    for await(const chunk of createReadStream(file))hash.update(chunk);
    return hash.digest('hex')===expected;
}
export async function download(entry,file) {
    if(existsSync(file)&&await checksum(file,entry.hash))return;
    await mkdir(path.dirname(file),{recursive:true});
    const temp=file+'.'+randomUUID()+'.part';
    console.log('Downloading',path.basename(file));
    try{
        const res=await fetch(entry.url,{headers:{'User-Agent':'Cem-Setup/0.1 (self-hosted Minecraft companion)'}});
        if(!res.ok)throw Error('Download failed for '+file+' (HTTP '+res.status+')');
        await pipeline(res.body,createWriteStream(temp,{flags:'wx'}));
        if(!await checksum(temp,entry.hash))throw Error('Checksum mismatch for '+file+' from '+new URL(entry.url).hostname);
        await rename(temp,file);
    }finally{await rm(temp,{force:true});}
}
