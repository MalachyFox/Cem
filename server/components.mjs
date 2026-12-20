import {download} from './download.mjs';
import lock from './mods.json' with {type:'json'};
import path from 'node:path';
export const versions=Object.keys(lock);
const latestVelocity={hash:'b42e65870c967e066c4ec464fcebfa115658facb676e0cce6077116b094e0b78',
    url:'https://fill-data.papermc.io/v1/objects/b42e65870c967e066c4ec464fcebfa115658facb676e0cce6077116b094e0b78/velocity-4.4.1-1.jar'};
export const velocity={hash:'b4e3164df5377346854dc6cb9e6a78022b1946ff69e89676313f5f6f1c6f0fb3',
    url:'https://fill-data.papermc.io/v1/objects/b4e3164df5377346854dc6cb9e6a78022b1946ff69e89676313f5f6f1c6f0fb3/velocity-3.5.1-615.jar'};
export async function components(dir,version,voice){
    if(!versions.includes(version))throw Error('Unknown Minecraft version.');
    const files=lock[version];
    const parts=[['velocity.jar',files.viaversion?latestVelocity:velocity],['game/fabric.jar',files.loader],
        ['game/mods/fabric-api.jar',files['fabric-api']],['game/mods/fabricproxy-lite.jar',files['fabricproxy-lite']]];
    if(voice)parts.push(['game/mods/voicechat.jar',files['simple-voice-chat']]);
    if(files.viaversion)for(const name of ['viaversion','viabackwards'])parts.push(['npc/plugins/'+name+'.jar',files[name]]);
    for(const [file,entry] of parts)await download(entry,path.join(dir,file));
}
