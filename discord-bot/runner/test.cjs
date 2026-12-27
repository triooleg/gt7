'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {chromium}=require('playwright-core');
const {WebSocketServer}=require('ws');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {openCoach,deferVoice}=require('./runner.cjs');

function wave(){
  const b=Buffer.alloc(44+9600);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
  b.writeUInt32LE(24000,24);b.writeUInt32LE(48000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);
  b.write('data',36);b.writeUInt32LE(b.length-44,40);
  for(let i=44;i<b.length;i+=2)b.writeInt16LE(Math.round(10000*Math.sin(i*.12)),i);
  return b;
}
test('Server coach generates real PCM without any phone. Delay is added once.',async()=>{
 const g={version:'sugo107376',car:3659,name:'SUGO',times:[[1,107376]],length:480,duration:12,
  path:Array.from({length:13},(_,i)=>[i*40,0,0,i,i*40,144]),
  lines:{brake:'Тормоз',gas:'Газ',full:'Полный газ',quick:'Газ',release:'Отпускай',short:'Отпускай',in1:'Правый'},
  zones:[{n:1,start:1.6,end:5.3,entry:3,side:'Правый',v:100,
   marks:['brake','release','gas','full'].map((key,i)=>({key,t:2+i,s:40*(2+i)}))}]};
 const httpd=http.createServer((req,res)=>{
   const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
   if(name.startsWith('api/v1/audio/')){res.setHeader('Content-Type','audio/wav');return res.end(wave())}
   if(name.startsWith('api/'))return res.end(JSON.stringify(name.endsWith('guide')?g:
     name.endsWith('status')?{voices:{denis:'Денис',irina:'Ирина',irina_uk:'Ірина'},ukrainian:{irina:'irina_uk'}}:{}));
   if(!/^[\w.-]+$/.test(name)||!fs.existsSync(path.resolve(__dirname,'../../web',name))){res.writeHead(404);return res.end()}
   res.setHeader('Content-Type',name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html');
   res.end(fs.readFileSync(path.resolve(__dirname,'../../web',name)));
 });
 const sock=new WebSocketServer({server:httpd});
 const calls=[],frames=[],errors=[];
 const mono=()=>performance.now()/1000;
 let start;
 sock.on('connection',ws=>{
   ws.on('message',b=>{
     const s=b.toString();
     if(s.startsWith('ping:'))ws.send(JSON.stringify({type:'pong',stamp:s.slice(5),now:mono()}));
     if(s.startsWith('cue:'))calls.push(s.split(':'));
   });
   const timer=setInterval(()=>{
     const t=mono()-start;
     const f=start?{car:3659,lap:1,sid:'session',lid:'lap',seq:Math.round(t*60),t,mono:mono(),total:5,
       speed:144,pos:[40*t,0,0],gas:0,brake:0,rpm:5000,gear:'4',wheelKmh:[144,144,144,144],
       tyres:[80,80,80,80],fuel:20,capacity:50}:null;
     ws.send(JSON.stringify({state:f?'running':'menu',generation:1,source:'live',f,hz:60,age:0,stats:{}}));
   },50);
   ws.once('close',()=>clearInterval(timer));
 });
 await new Promise(resolve=>httpd.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,args:['--autoplay-policy=no-user-gesture-required']});
 try{
   const cfg={origin:'http://127.0.0.1:'+httpd.address().port,key:'test'};
   const w=await openCoach(browser,cfg,{delay:180,settings:{coach:'1',engineerVoice:'irina'}},
     b=>{assert.equal(b.length,1920);frames.push(mono())});
   w.page.on('pageerror',e=>errors.push(e.message));
   assert.deepEqual(await w.inspect(),{ok:true,voice:'irina'});
   const ru={enabled:true,delay:180,settings:{coach:'1',engineerVoice:'irina'}};
   const uk={...ru,settings:{...ru.settings,engineerVoice:'irina_uk'}};
   assert.equal(await deferVoice(w,ru,uk),false);
   start=mono();
   await new Promise(r=>setTimeout(r,5000));
   console.log(calls.map(c=>[c[1],c[6]]),frames.length,errors);
   assert.deepEqual(errors,[]);
   for(const [key,lead] of [['brake','660'],['gas','730'],['full','730']]){
     const call=calls.find(c=>c[1]===key);
     assert.equal(call?.[6],lead,key);
     assert(frames.some(t=>Math.abs(t-start-(call[5]-lead)/1000)<.25),key);
   }
   assert(frames.length>20);
   assert.equal(await deferVoice(w,ru,uk),true);
   assert.equal(await deferVoice(w,ru,{...uk,enabled:false}),false);
   assert.equal(await deferVoice(w,ru,{...uk,settings:{...uk.settings,coach:'0'}}),false);
   start=null;
   await w.page.waitForFunction(()=>state==='menu');
   assert.equal(await deferVoice(w,ru,uk),false);
   await w.context.close();
   const changed=await openCoach(browser,cfg,uk,()=>{});
   assert.deepEqual(await changed.inspect(),{ok:true,voice:'irina_uk'});
   assert.equal(await changed.page.inputValue('#speechLanguage'),'uk');
 }finally{await browser.close();sock.close();httpd.close()}
});
