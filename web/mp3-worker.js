'use strict';
importScripts('/lame.js');
let sid,encoder,buffer=[],bytes=0,offset=0;
const queue=[];
async function pump(){
 while(queue.length){
  const item=queue[0];
  for(let n=0;n<3;n++){
   try{
    const result=await fetch('/api/v1/recording?sid='+item.sid+'&offset='+item.offset,{
     method:'POST',headers:{'Content-Type':'audio/mpeg'},body:item.body,signal:AbortSignal.timeout(3000)});
    if(result.ok)break;
    if(result.status<500)break;
   }catch{}
  }
  queue.shift();
 }
}
function encode(part,last=false){
 if(part.length){buffer.push(part);bytes+=part.length}
 if(!bytes||(!last&&bytes<14000))return;
 if(queue.length<12){
  queue.push({sid,offset,body:new Blob(buffer,{type:'audio/mpeg'})});
  if(queue.length===1)pump();
 }
 offset+=bytes;bytes=0;buffer=[];
}
onmessage=({data})=>{
 if(data.pcm){
  if(encoder)encode(encoder.encodeBuffer(data.pcm));
  return;
 }
 if(encoder)encode(encoder.flush(),true);
 sid=data.sid;offset=data.offset;
 encoder=sid?new lamejs.Mp3Encoder(1,48000,96):null;
};
