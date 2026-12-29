'use strict';
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
let now=0,room=10,history=false;
const heard=[],cancelled=[];
const c=vm.createContext({
 window:{},document:{documentElement:{lang:'uk'}},api:'/',enabled:true,testing:false,blocked:false,
 audioHidden:()=>false,$:id=>id==='historyDialog'?{open:history}:{value:1},roleAllowed:()=>true,roleMix:()=>({level:1}),
 priority:0,current:null,betweenCalls:()=>false,lapReport:null,voiceQuery:()=>'',radioFrame:null,
 audioBuffer:async key=>({duration:2,key}),joinAdvice:b=>({duration:b.length*2}),speechGap:.4,
 raceUpdates:new Map(),adviceQueue:[],cockpit:{frequency:()=>35},lastRadio:-Infinity,
 performance:{now:()=>now},trainer:{locked:true},last:0,clearStraight:(_,s)=>room>s,fitsRadio:s=>s<room,
 speak:e=>{heard.push(e);c.current=e},cancel:()=>{cancelled.push(c.current);c.current=null},
 finishAllowed:()=>true,ctx:{currentTime:1},radioFreeAt:0,setTimeout:fn=>fn()
});
vm.runInContext(fs.readFileSync('web/pace-radio.js','utf8'),c);
const p=c.window.PaceRadio;
const tick=(f,extra={})=>{
 const m={source:'live',state:'running',f,...extra};
 now=c.last=f.mono*1000;c.radioFrame=f;p.observe(m,f,0);p.play(m,f,0);
};
const f={sid:'s',lap:8,car:1,t:10,speed:160,gas:100,mono:50};
const result=(lap,last_ms,extra={})=>p.result({sid:f.sid,lap,last_ms,comparable:true,...extra});
async function test(){
 tick(f);
 for(let i=2;i<=7;i++)result(i,i<=4?91000:90000);
 result(7,100000);result(8,70000,{comparable:false});
 assert.equal(p.stats().trend,'runfaster');
 room=1;tick(f);await Promise.resolve();tick(f);assert.equal(heard.length,0);
 room=9;c.priority=4;tick(f);assert.equal(heard.length,0);
 c.priority=0;tick(f);await Promise.resolve();tick(f);assert.equal(heard.length,1);
 c.current=null;tick(f);assert.equal(heard.length,1);
 tick({...f,speed:0,gas:0});assert.equal(heard.length,1);
 const pit={pitStop:{active:true,id:'pit'}},parked={...f,pitActive:true,speed:0,gas:0};
 c.raceUpdates.set('pit_entry',{});tick(parked,pit);assert.equal(heard.length,1);
 c.raceUpdates.clear();tick(parked,pit);await Promise.resolve();tick(parked,pit);
 assert.equal(heard.length,2);assert.equal(heard.at(-1).pacePit,8);
 tick({...parked,speed:2},pit);assert.equal(cancelled.length,1);
 tick(parked,pit);assert.equal(heard.length,2);
 await p.afterFinish({sid:'s',finished:true,id:'f'});assert.equal(heard.length,3);assert(heard.at(-1).paceFinish);
 await p.afterFinish({sid:'s',finished:true,id:'f'});assert.equal(heard.length,3);
 c.current=null;
 tick({...f,sid:'new'});assert.equal(p.stats(),null);
 c.RaceDirector={quiet:()=>false};c.voiceQuery=()=>'?voice=test';
 await p.afterFinish({sid:'new',finished:true,id:'r'});
 assert.equal(heard.length,4);assert.match(heard.at(-1).buffer.key,/finish-review\?voice=test&sid=new/);
 c.current=null;
 tick({...f,sid:'next'});
 assert(!heard.at(-1).valid());
 c.audioBuffer=async()=>{tick({...f,sid:'again'});return {duration:2}};
 await p.afterFinish({sid:'next',finished:true,id:'r2'});
 assert.equal(heard.length,4);
 console.log('Pace: pedal priority, pit entry priority, ordinary stop, restart, finish, duplicate protection OK');
}
test().catch(err=>{console.error(err);process.exitCode=1});
