// Factual observations only. The player decides what they mean and which
// lessons to keep. No model transcripts, images or generated conclusions.
export function daybook(bot,life,save){
    const fresh=()=>({fromDay:bot.time?.day,actions:0,failures:0,attacks:0,deaths:0,pickups:0,recent:[]});
    let period=life.period??=fresh();
    function note(entry){
        period.recent.push(entry);
        if(period.recent.length>6)period.recent.shift();
    }
    function hurt(e,source){
        if(e!==bot.entity||!source||source===e)return;
        period.attacks++;
        period.lastAttacker=source.type==='player'?'player':source.name;
    }
    function death(){
        period.deaths++;
        note({death:bot.game.dimension});
        save();
    }
    function pickup(e){if(e===bot.entity)period.pickups++;}
    const listeners={entityHurt:hurt,death,playerCollect:pickup};
    for(const [name,fn] of Object.entries(listeners))bot.on?.(name,fn);
    return {
        finished(job,outcome){
            period.actions++;
            if(outcome.failed||outcome.interrupted)period.failures++;
            if(job.reaction||outcome.failed||outcome.interrupted){
                note({action:job.label.slice(0,90),outcome:String(outcome.result??'').slice(-155)});
            }
        },
        review(){
            const summary={...period,toDay:bot.time?.day};
            period=life.period=fresh();
            life.lastPeriod=summary;
            save();
            return summary;
        },
        close(){for(const [name,fn] of Object.entries(listeners))bot.off?.(name,fn);}
    };
}
