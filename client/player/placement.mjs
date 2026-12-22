// A use-on-block action can activate its support instead of placing the block.
// Only clean up the window created by this particular placement.
export function guardPlacement(bot){
 const restore=[];
 for(const key of ['placeBlock','_placeBlockWithOptions']){
  const original=bot[key];
  if(typeof original!=='function')continue;
  const guarded=async function(...args){
   if(bot.currentWindow)throw Error('Close the current container before placing a block.');
   let opened;
   const capture=w=>{opened??=w};
   bot.on('windowOpen',capture);
   try{return await original.apply(this,args)}
   finally{
    bot.off('windowOpen',capture);
    if(opened&&opened===bot.currentWindow)bot.closeWindow(opened);
   }
  };
  bot[key]=guarded;
  restore.push(()=>{if(bot[key]===guarded)bot[key]=original});
 }
 return ()=>restore.forEach(f=>f());
}
