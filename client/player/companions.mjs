// Current server positions only. The local entity view is faster at close
// range and is also the fallback if the server stream goes away.
const valid=/^[A-Za-z0-9_]{3,16}$/;
const dim=value=>String(value).replace(/^minecraft:/,'');
const point=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
export function roster(bot,now=Date.now){
    let remote=new Map(),received=-Infinity,previous=new Map();
    function receive(text){
        const next=new Map();
        for(const line of text.trim().split('\n')){
            const [name,world,x,y,z]=line.split(' ');
            if(!valid.test(name)||name===bot.username||!world||!/^[-a-z0-9_:./]+$/.test(world))continue;
            const position={x:Number(x),y:Number(y),z:Number(z)};
            if(Object.values(position).every(Number.isSafeInteger))next.set(name,{name,position,dimension:dim(world)});
        }
        remote=next;received=now();
    }
    function players(){
        const own=bot.entity.position,dimension=dim(bot.game.dimension),out=[];
        for(const [name,p] of Object.entries(bot.players)){
            if(!valid.test(name)||name===bot.username)continue;
            let row=now()-received<3500?remote.get(name):null;
            if(p.entity?.position&&(!row||row.dimension===dimension))row={name,dimension,position:point(p.entity.position)};
            if(!row){out.push({name,position:null,distance:null,dimension:null});continue;}
            const {x,y,z}=row.position;
            const distance=dimension===row.dimension?Math.round(Math.hypot(x-own.x,y-own.y,z-own.z)):null;
            out.push({...row,distance});
        }
        return out.sort((a,b)=>(a.distance??Infinity)-(b.distance??Infinity));
    }
    // Keep exact locations local. Only announce changes in who can hear voice.
    function changes(){
        const next=new Map(),events=[];
        for(const p of players()){
            const where=p.distance==null?(p.dimension||'online'):p.distance<=24?'in voice range':'out of voice range';
            next.set(p.name,where);
            if(previous.get(p.name)!==where)events.push({presence:p.name,status:where});
        }
        for(const name of previous.keys())if(!next.has(name))events.push({presence:name,status:'left'});
        previous=next;
        return events;
    }
    function position(name){
        const p=players().find(p=>p.name===name);
        return p?.distance!=null?{...p.position}:null;
    }
    return {receive,players,changes,position};
}
