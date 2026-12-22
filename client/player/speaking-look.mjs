// A background gesture for proximity speech. It never takes movement controls.
export function speakingLook(bot,peer,busy,now=Date.now){
 let listener=peer,until=0,hurtUntil=0,logged=false;
 const hurt=e=>{if(e===bot.entity)hurtUntil=now()+2000};
 const clear=()=>{until=0};
 const tick=()=>{
  if(now()>=until||now()<hurtUntil||!bot.entity||bot.health<=0||bot.isSleeping||busy())return;
  if(bot.vehicle||bot.targetDigBlock||bot.currentWindow||bot.usingHeldItem||bot.pathfinder?.isMoving?.()||bot.pathfinder?.isMining?.())return;
  if(['forward','back','left','right','jump'].some(k=>bot.getControlState(k)))return;
  const other=bot.players[listener]?.entity,me=bot.entity;
  if(!other?.position||other.isValid===false||other.position.distanceTo(me.position)>24)return;
  const d=other.position.offset(0,other.eyeHeight??(other.height||1.8)*.89,0).minus(me.position.offset(0,me.eyeHeight??1.62,0));
  const horizontal=Math.hypot(d.x,d.z);
  if(horizontal<.08)return;
  const yaw=Math.atan2(-d.x,-d.z)-me.yaw;
  const dy=Math.atan2(Math.sin(yaw),Math.cos(yaw)),dp=Math.atan2(d.y,horizontal)-me.pitch;
  if(!Number.isFinite(dy+dp)||Math.hypot(dy,dp)<.028)return;
  const step=Math.min(.52,.23/Math.hypot(dy,dp));
  if(!logged){logged=true;console.log('CEM_LOOK',listener);}
  void bot.look(me.yaw+dy*step,me.pitch+dp*step,false).catch(()=>{});
 };
 const message=m=>{if(m?.speakingTo&&(!peer||m.speakingTo===peer)&&Number.isFinite(m.until)){listener=m.speakingTo;until=m.until;logged=false;}};
 bot.on('physicsTick',tick);bot.on('entityHurt',hurt);bot.on('death',clear);
 return {tick,message,close(){clear();bot.off('physicsTick',tick);bot.off('entityHurt',hurt);bot.off('death',clear)}};
}
