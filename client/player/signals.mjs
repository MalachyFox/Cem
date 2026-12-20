// Only observations that can change the next action go here. A batch stays
// reserved until the active turn accepts it. A racing completion returns it
// to the next decision. Ambient sound windows are kept separate.
export function signals(){
    let queue=[];
    const key=e=>e.presence?'presence:'+e.presence:e.watch?'watch:'+e.watch:e.jobEnd?'job:'+e.jobEnd:e.danger?'danger:'+e.danger:e;
    const pending=()=>queue.filter(q=>!q.reserved).map(q=>q.event);
    return {
        post(event){
            queue=queue.filter(q=>key(q.event)!==key(event));
            queue.push({event,reserved:false});
            if(queue.length>16)queue.shift();
        },
        pending,
        clear(){queue=[];},
        removeWatch(name){queue=queue.filter(q=>q.event.watch!==name);},
        claim(){
            const batch=queue.filter(q=>!q.reserved);
            if(!batch.length)return;
            for(const q of batch)q.reserved=true;
            return {
                events:batch.map(q=>q.event),
                accept(){queue=queue.filter(q=>!batch.includes(q));},
                retry(){for(const q of batch)q.reserved=false;}
            };
        }
    };
}
