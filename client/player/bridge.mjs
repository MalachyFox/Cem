import net from 'node:net';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

// A stdio tool server for this one agent process. Only its parent owns a bot.
// Nothing is exposed to the Internet or added to the user's Codex config.
const prefix='\\\\.\\pipe\\cem-player-';
const reply=(id,result)=>JSON.stringify({jsonrpc:'2.0',id,result})+'\n';
export function toolsPipe(specs,invoke){
    const address=prefix+randomUUID();
    const sockets=new Set();
    const server=net.createServer(socket=>{
        sockets.add(socket);socket.on('error',()=>socket.destroy());socket.on('close',()=>sockets.delete(socket));
        createInterface({input:socket}).on('line',async line=>{
            if(line.length>90000){socket.destroy();return;}
            let m;try{m=JSON.parse(line);}catch{return;}
            if(m.id==null)return;
            if(m.method==='tools/list'){socket.write(reply(m.id,{tools:specs.map(({write,destructive,...s})=>({...s,annotations:{readOnlyHint:!write,destructiveHint:!!destructive,openWorldHint:false}}))}));return;}
            const name=m.params?.name;
            let delivery;
            try{
                if(m.method!=='tools/call'||!specs.some(t=>t.name===name))throw Error('Unknown game tool');
                const result=await invoke(name,m.params?.arguments??{});
                delivery=result.delivery;
                const content=[{type:'text',text:JSON.stringify(result.data).slice(0,14000)}];
                if(result.observation)content.push({type:'text',text:JSON.stringify({observation:result.observation})});
                if(result.previousPng)content.push({type:'image',mimeType:'image/png',data:result.previousPng.toString('base64')});
                if(result.png)content.push({type:'image',mimeType:'image/png',data:result.png.toString('base64')});
                if(socket.destroyed)delivery?.retry();
                else socket.write(reply(m.id,{content}),err=>err?delivery?.retry():delivery?.accept());
            }catch(e){delivery?.retry();if(!socket.destroyed)socket.write(reply(m.id,{isError:true,content:[{type:'text',text:String(e.message).slice(0,230)}]}));}
        });
    });
    const ready=new Promise((resolve,reject)=>{server.once('error',reject);server.listen(address,resolve);});
    const args=[fileURLToPath(import.meta.url),'--stdio',address];
    return {ready,config:'mcp_servers.cem={command='+JSON.stringify(process.execPath)+',args='+JSON.stringify(args)+',enabled=true,required=true,tool_timeout_sec=105,tools={'+specs.filter(s=>s.write).map(s=>s.name+'={approval_mode="approve"}').join(',')+'}}',close(){for(const s of sockets)s.destroy();server.close();}};
}
if(process.argv[2]==='--stdio'&&process.argv[3]?.startsWith(prefix)){
    const conn=net.connect(process.argv[3]);
    conn.on('error',()=>process.exit(1));conn.on('close',()=>process.exit());
    conn.pipe(process.stdout,{end:false});
    const input=createInterface({input:process.stdin});
    input.once('close',()=>conn.end());
    input.on('line',line=>{
        let m;try{m=JSON.parse(line);}catch{return;}
        if(m.id==null)return;
        if(m.method==='initialize')process.stdout.write(reply(m.id,{protocolVersion:m.params.protocolVersion,serverInfo:{name:'cem',version:'1.0.0'},capabilities:{tools:{}}}));
        else if(m.method==='ping')process.stdout.write(reply(m.id,{}));
        else if(['tools/list','tools/call'].includes(m.method))conn.write(line+'\n');
        else process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'Unknown method'}})+'\n');
    });
}
