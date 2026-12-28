'use strict';
const assert=require('node:assert/strict');
const {deriveRaceModel}=require('./web/race-model.js');
function zone(n,s,t,side='Правый'){
 return {n,side,entry:t+1,v:102,marks:['brake','release','gas','full'].map((key,i)=>({key,t:t+i,s:s+50*i}))};
}
const profile={version:'learned1',car:42,reference:'first',length:2000,duration:40,
 path:[[0,0,0,4,200,180]],zones:[zone(1,400,8),zone(2,650,13,'Левый')]};
const coach={locked:true,lid:'lap',index:0,sid:'s'};
const message={source:'live',state:'running',f:{sid:'s',lid:'lap',lap:1,total:3,car:42,gear:4,t:4,seq:1,
 rpm:6800,speed:180,delta:-175,brake:0,gas:100,fuel:23.4,capacity:50}};
const data=(f={},m={})=>({...message,...m,f:{...message.f,...f}});
const model=(options={})=>{
 const {f,m,age=0,driver,profile:g=profile,...ui}=options;
 return deriveRaceModel(data(f,m),{...coach,...driver},g,age,ui);
};
const lift={start:0,end:900,action:{key:'lift',priority:2,lap:1,zone:1}};
assert.equal(model({active:lift}).action.key,'lift');
assert.equal(model({active:lift,f:{brake:85}}).action,null);
const snap=model();
assert.equal(snap.gap,200);
assert.equal(snap.eta,4);
assert.equal(snap.f.brake,0);
assert.equal(snap.f.delta,-175);
assert.equal(model({f:{speed:90}}).eta,8);
assert.equal(model({f:{speed:19}}).eta,null);
assert(Math.abs(model({driver:{before:{time:4.4}},age:100}).eta-3.5)<1e-6);
assert.equal(model({f:{fuel:75}}).f.fuel,null);
assert.equal(model({f:{speed:NaN,rpm:Infinity}}).f.rpm,null);
assert.equal(model({f:{gear:'N'}}).f.gear,'N');
assert.equal(model({f:{brake:undefined}}).f.brake,null);
for(const options of [{f:{gear:'R'}},{driver:{index:-1}},{driver:{wide:true}},{driver:{reversed:true}},
 {m:{source:'replay'}},{f:{car:1}},{f:{lid:'other'}},{f:{sid:'other'}},{age:181},
 {profile:{...profile,version:'unknown'}},{profile:{...profile,path:[[NaN,0,0,4,200,90]]}}]){
 const x=model(options);assert.equal(x.z,null);assert.equal(x.f.delta,null);
}
for(const options of [{coachOn:false},{focus:2},{drill:{n:1,mode:'silent'}}])assert.equal(model(options).z,null);
assert.equal(model({drill:{n:1,gear:3,speed:95}}).gear,3);
const planned={...zone(1,385,7.7),surface:'dry',lap:1};
const adjusted={plans:{1:planned},surface:'dry'};
assert.equal(model({driver:{driver:adjusted}}).gap,185);
assert.equal(model({driver:{driver:{...adjusted,surface:'wet'}}}).gap,200);
const stop={sid:'s',id:'slot',active:true};
const fill={sid:'s',id:'slot',revision:5,unit:'l',target:35,add:11.6};
const pit=(changes={},ui={})=>model({f:{pitActive:true},m:{pitStop:{...stop,...changes}},refuel:fill,...ui});
assert.deepEqual(pit().refuel,fill);
assert.equal(pit({sid:'x'}).refuel,null);
assert.equal(pit({added:.1}).refuel.add,undefined);
assert.equal(fill.add,11.6);
assert.equal(pit({},{m:{pitStop:stop,refuel:null},refuel:null}).refuel,null);
assert.equal(pit({},{f:{pitActive:false}}).refuel,null);
const wrapProfile={...profile,zones:[zone(1,100,2)],path:[[1,2,3,39,1950,150]]};
assert.equal(model({profile:wrapProfile}).gap,150);
assert.equal(model({profile:wrapProfile,f:{lap:3}}).z,null);
assert.equal(model({profile:wrapProfile,f:{finished:true}}).z,null);
console.log('Race model OK');
const {stepContext:step}=require('./web/race-context.js');
const instant=(x,t=0)=>step(null,x,t);
const observe=(seq,options={})=>model({...options,f:{...options.f,seq}});
for(const state of ['menu','waiting','unconfirmed'])assert.equal(instant(model({m:{state}})).screen,'waiting');
assert.equal(instant(model({profile:null,f:{brake:85}})).screen,'race');
let c=instant(observe(1,{driver:{before:{s:190}}}));
assert.equal(c.screen,'race');
c=step(c,observe(2),15);
assert.equal(c.screen,'race');
c=step(c,observe(2),16);
assert.equal(c.screen,'race');
c=step(c,observe(3,{driver:{before:{s:210}}}),32);
assert.equal(c.phase,'APPROACH');
assert.equal(step(c,observe(2),33),c);
const near=c;
const far=seq=>observe(seq,{f:{speed:90}});
c=step(c,far(4),45);
assert.equal(step(c,far(5),344).screen,'corner');
assert.equal(step(c,far(6),345).screen,'race');
const event=(key='brake',start=100,end=300)=>({start,end,priority:4,action:{key,priority:4,zone:1,lap:1}});
for(const [code,key] of Object.entries({brake:'brake',soft:'soft',short:'release',release:'release',gas:'gas',quick:'gas',full:'full'})){
 const cue=observe(4,{active:event(code)});
 assert.notEqual(instant(cue,99).phase,'ACTION');
 assert.equal(instant(cue,100).phase,'ACTION');
 assert.equal(instant(cue,100).reason,key);
 assert.notEqual(instant(cue,300).phase,'ACTION');
}
const exit=observe(5,{driver:{before:{time:10.1,s:505}}});
assert.equal(exit.mark.key,'full');
assert.equal(step(near,exit,200).phase,'EXIT');
const linked=observe(6,{driver:{before:{time:11.1,s:555}}});
assert.equal(linked.z.side,'Левый');
assert.equal(step(near,linked,250).key,2);
const passed=observe(7,{driver:{before:{time:16.1,s:805}}});
assert.equal(step(near,passed,500).screen,'race');
assert.equal(step(near,observe(5,{f:{gear:'R'}}),500).screen,'race');
assert.equal(step(near,observe(5,{driver:{locked:false}}),500).screen,'race');
assert.equal(step(near,observe(5,{profile:{...profile,reference:'new'}}),500).screen,'race');
assert.equal(step(near,observe(5,{f:{finished:true}}),500).screen,'finish');
assert.equal(step(near,observe(5,{f:{speed:0}}),500).screen,'race');
const strategy={sid:'s',lap:1,plan_id:'B',revision:3,action:'Боксы'};
const plan=instant(observe(1,{m:{strategy}}));
assert.equal(plan.screen,'race');
assert(step(plan,observe(2,{m:{strategy:{...strategy,revision:2}}}),25).stalePlan);
const nextPit=(seq,changes={},fields={},r=fill)=>pit(changes,{f:{seq,pitActive:true,...fields},refuel:r});
c=step(near,nextPit(4),90);
assert.equal(c.screen,'pit');
assert.equal(c.phase,'ENTRY');
c=step(c,nextPit(5,{added:1},{lid:'b',lap:2}),110);
assert.equal(c.phase,'SERVICE');
const done={active:false,done:true,added:11.6};
const result={...fill,added:11.6,deviation:0};
delete result.add;
c=step(c,nextPit(6,done,{},result),150);
assert.equal(c.phase,'DONE');
assert.equal(c.screen,'pit');
c=step(c,nextPit(7,done,{pitActive:false},result),180);
assert.equal(c.screen,'corner');
assert.equal(c.summary.added,11.6);
assert.equal(step(c,nextPit(8,done,{pitActive:false},result),4179).summary.added,11.6);
assert.equal(step(c,nextPit(8,done,{pitActive:false},result),4180).summary,null);
assert.equal(step(c,nextPit(8,{id:'another'}),210).summary,null);
assert.equal(instant(nextPit(8,done,{pitActive:false},result)).summary,null);
c=instant(nextPit(9));
c=step(c,observe(10),511);
assert.equal(c.screen,'pit');
assert.equal(step(c,observe(10),512).screen,'pit');
c=step(c,observe(11),520);
assert.notEqual(c.screen,'pit');assert.equal(c.summary,null);
for(const [age,screen] of [[180,'corner'],[181,'delay'],[749,'delay'],[750,'stale']]){
 const x=observe(5,{age});
 assert.equal(step(near,x,age).screen,screen);
 if(age>180){assert.equal(x.z,null);assert.equal(x.f.delta,null)}
 if(age>=750)assert.equal(x.f.speed,undefined);
}
assert.equal(step(near,model({hidden:true}),300).screen,'offline');
assert.equal(step(near,model({m:{state:'pause'}}),300).screen,'pause');
assert.equal(step(near,model({m:{source:'demo'}}),300).screen,'race');
assert.equal(step(instant(observe(0xffffffff)),observe(0),16).screen,'corner');
const first=instant(observe(undefined,{frameId:1}));
assert.equal(step(first,observe(undefined,{frameId:1}),16).screen,'race');
assert.equal(step(first,observe(undefined,{frameId:2}),16).screen,'corner');
console.log('Race context OK');
