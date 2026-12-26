const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const controls={},prefs=new Map(),revoked=[],downloads=[];
let bytes=100,approved=false;
function element(){
  return {style:{},addEventListener(type,fn){this[type]=fn},parentElement:{closest:()=>null},
    querySelector:k=>controls[k]??=element(),appendChild(e){this.child=e},pause(){},load(){},removeAttribute(k){delete this[k]},
    getBoundingClientRect:()=>({left:0,top:0,width:400,height:200}),setPointerCapture(){},
    getContext:()=>({drawImage(){}}),click(){downloads.push(this.download)},toBlob(fn){fn({size:bytes})}};
}
const document={...element(),createElement:element,getElementById:k=>controls[k]??=element()};
const ctx={window:element(),document,crypto:require('node:crypto').webcrypto,
 localStorage:{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v),removeItem:k=>prefs.delete(k)},
 URL:{createObjectURL:()=> 'blob:local',revokeObjectURL:k=>revoked.push(k)},
 MutationObserver:class{observe(){}},confirm:()=>approved,setTimeout:f=>f()};
vm.runInNewContext(fs.readFileSync('web/vision.js','utf8'),ctx);
const view=ctx.window.Vision.create(),q=k=>controls['#vision'+k];
const file=q('File'),video=q('Video'),c=q('Canvas');
assert.equal(prefs.size,0);
file.files=[{type:'application/x-mpegURL'}];file.onchange();assert(!video.src);
file.files=[{type:'video/mp4',name:'private.mp4'}];file.onchange();
Object.assign(video,{videoWidth:2560,videoHeight:1440,currentTime:1,readyState:3});
video.onloadeddata();q('Freeze').onclick();
q('Scale').value='100';q('Layout').value='standard';q('Language').value='ru';q('Region').value='position';
function drag(x,y){
  c.onpointerdown({pointerId:1,clientX:40,clientY:20});
  c.onpointerup({pointerId:1,clientX:x,clientY:y});
}
drag(120,60);assert(q('Export').disabled);
q('Visible').checked=true;q('Visible').onchange();
drag(390,195);assert(q('Export').disabled);
drag(120,60);assert(!q('Export').disabled);assert.equal(prefs.size,0);
q('Save').onclick();assert.equal(prefs.size,1);
const profile=JSON.parse([...prefs.values()][0]);
assert.deepEqual(Object.keys(profile).sort(),['aspect','height','language','layout','profile','regions','scale','width']);
assert.equal(profile.width,2560);assert(Math.abs(profile.regions.position[2]-.2)<1e-8);
q('Export').onclick();assert.equal(downloads.length,0);
approved=true;bytes=512*1024+1;q('Export').onclick();assert.equal(downloads.length,0);
bytes=400;q('Export').onclick();assert.deepEqual(downloads,['hud-position.png']);
q('Scale').value='120';q('Scale').oninput();q('Load').onclick();assert(q('Box').hidden);
q('Scale').value='100';q('Load').onclick();assert(q('Export').disabled);
q('Visible').checked=true;q('Visible').onchange();assert(!q('Export').disabled);
document.hidden=true;document.visibilitychange();assert(!video.src);assert.equal(c.width,0);assert.equal(c.height,0);
assert.equal(revoked.length,2);view.stop();assert.equal(revoked.length,2);
q('Delete').onclick();assert.equal(prefs.size,0);
console.log('Vision local video, normalized regions, profile isolation, consent, cap and stop PASS');
