'use strict';
// One transition per observation. A watchdog, a language change and a scheduled
// Web Audio start may all repaint the same observation without confirming it.
function stepContext(previous,x,now){
 const same=previous&&previous.source===x.source&&previous.sid===x.sid&&
    previous.car===x.f.car&&previous.track===x.track&&previous.direction===x.direction;
 const p=same?previous:null;
 const comparable=p&&p.seq!=null&&x.seq!=null;
 const step=comparable?(x.seq-p.seq)>>>0:null;
 const sample=!p||(comparable?step!==0:x.frameId==null||p.frameId!==x.frameId);
 const state={source:x.source,sid:x.sid,lid:x.lid,car:x.f.car,track:x.track,direction:x.direction,
   version:x.version,reference:x.reference,seq:x.seq,frameId:x.frameId,since:now,expiresAt:null,
   phase:null,key:null,summary:null,summaryUntil:0,stopId:null,doneId:p?.doneId??null,
   revision:p?.revision??null,stalePlan:false};
 function show(screen,reason,phase=null,key=null){
  state.screen=screen;state.reason=reason;state.phase=phase;state.key=key;
  if(p&&p.screen===screen&&p.key===key&&p.phase===phase)state.since=p.since;
  return state;
 }
 if(x.state==='offline')return show('offline','offline');
 if(x.state==='stale'||x.state==='running'&&x.age>=750)return show('stale','stale');
 if(x.state==='pause')return show('pause','pause');
 if(!x.ok)return show('waiting',x.state||'waiting');
 if(!x.fresh&&!x.f.finished)return show('delay','delay');
 if(x.f.finished)return show('finish','finish');
 // The receiver changes session when its counter resets. Within a session
 // uint32 wrap is forward, while a negative modular step is a late packet.
 if(step>=0x80000000)return p;
 const revision=x.strategy?.revision;
 if(Number.isSafeInteger(revision)){
  state.stalePlan=state.revision!=null&&revision<state.revision;
  if(!state.stalePlan)state.revision=revision;
 }
 const oldPit=p?.screen==='pit',other=x.stopId&&p?.stopId&&x.stopId!==p.stopId;
 const complete=x.done&&!other&&oldPit&&p.doneId!==x.stopId;
 if(!other&&p&&(p.summaryUntil>now||oldPit&&p.summary)){
  state.summary=p.summary;state.summaryUntil=p.summaryUntil;
 }
 if(complete){
  state.doneId=x.stopId;
  state.summary=x.refuel||(x.summary?{id:x.stopId,text:x.summary}:null);
 }else if(x.done&&!oldPit)state.doneId=x.stopId; // No replay on reconnect.
 if(x.pit){
  state.stopId=x.stopId??p?.stopId??null;
  if(other||!oldPit&&!x.done){state.summary=null;state.summaryUntil=0}
  if(state.summary)state.summaryUntil=Infinity;
  const phase=x.done?'DONE':x.servicing?'SERVICE':'ENTRY';
  const reason=x.done?'done':x.service!==x.lane?'pit-flags':x.servicing?'service':'lane';
  return show('pit',reason,phase,state.stopId);
 }
 if(oldPit&&!x.done&&!other&&!(p.leaving&&sample)){
  state.stopId=p.stopId;state.leaving=true;
  return show('pit','confirm-exit','ENTRY',p.stopId);
 }
 if(state.summary){
  state.stopId=state.summary.id;
  // The four-second window starts once at the exit, not at stop.done.
  if(oldPit)state.summaryUntil=now+4000;
 }
 if(!x.locked||!x.z)return show('race',x.locked?'straight':'unlocked');
 const key=x.z.n,adjacent=p&&p.reference===x.reference&&p.version===x.version&&
   (p.lid===x.lid||p.wrap&&p.lap+1===x.lap);
 const held=adjacent&&p.screen==='corner'&&p.key===key;
 state.wrap=x.wrap;state.lap=x.lap;
 if(x.action&&x.action.start<=now&&now<x.action.end){
  state.expiresAt=x.action.end;
  return show('corner',x.action.key,'ACTION',key);
 }
 if(!x.mark)return show('race','passed');
 if(x.preview||x.entered){
  return show('corner',x.entered?'passing':'preview',x.entered?'EXIT':'APPROACH',key);
 }
 if(!Number.isFinite(x.eta))return show('race','no-eta');
 if(held){
  if(x.eta>5){
   state.farSince=p.farSince??now;
   if(now-state.farSince>=300)return show('race','away');
  }
  return show('corner','held','APPROACH',key);
 }
 if(x.eta>4)return show('race','distant');
 if(adjacent&&(p.screen==='corner'||p.candidate===key&&sample)||oldPit){
  return show('corner','near','APPROACH',key);
 }
 state.candidate=key;
 return show('race','confirm');
}
if(typeof module!=='undefined')module.exports={stepContext};
