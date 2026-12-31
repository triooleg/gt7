'use strict';
// A scripted example. No access to the player's console, voice or session data.
(()=>{
 const tour=document.getElementById('remote-tour');
 if(!tour)return;
 const uk=document.documentElement.lang==='uk',play=tour.querySelector('#tourPlay');
 const scenes=[...tour.querySelectorAll('.tourScene')],tabs=[...tour.querySelectorAll('.tourBar [data-view]')];
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const ns='http://www.w3.org/2000/svg',lime='#c2ff40',red='#ff786a',card='#171e27',white='#f5f8fb';
 function svg(parent,tag,attrs){
  const node=document.createElementNS(ns,tag);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  parent.append(node);return node;
 }
 const rect=(p,x,y,width,height,fill=card,rx=0)=>svg(p,'rect',{x,y,width,height,fill,rx});
 function label(p,x,y,size,fill=white){
  const node=svg(p,'text',{x,y,fill,'font-size':size,'text-anchor':'middle'});
  return text=>{if(node.textContent!==text)node.textContent=text};
 }
 let active=0,seconds=14,playing=!reduced.matches,visible=false,timer=0,prior=0;
 const track='69.8,79.2 133.7,74.8 218.7,75.7 282.6,79.2 307.1,84.5 310.6,92.3 306.2,102.8 295.7,118.6 277.3,137 258.9,150.1 242.3,151.9 225.7,148.4 211.6,150.1 202.9,164.2 196.8,183.4 188,197.4 173.1,202.7 155.6,202.7 140.7,197.4 131.9,183.4 125.8,164.2 117.1,150.1 102.2,147.5 84.6,150.1 69.8,150.1 58.4,144.9 49.6,137 46.1,126.5 43.5,110.7 46.1,92.3 69.8,79.2';
 const coords=track.split(' ').map(x=>x.split(',').map(Number));
 const length=[0];
 coords.slice(1).forEach(([x,y],i)=>length.push(length[i]+Math.hypot(x-coords[i][0],y-coords[i][1])));
 const corners=[6,11,15,20,24,27].map(i=>length[i]);
 const total=length[length.length-1];
 const views=scenes.map((scene,i)=>{
  const screen=scene.querySelector('.tourData'),lines=[...scene.querySelectorAll('.tourLine')];
  const arrows=scene.querySelectorAll('.tourArrows g');
  function highlight(n){
   lines.forEach((b,k)=>{b.setAttribute('aria-pressed',n===k);arrows[k].classList.toggle('lit',n===k)});
  }
  lines.forEach((b,k)=>b.onclick=()=>highlight(k));highlight(0);
  if(i===3){
   const ring=svg(screen,'circle',{cx:207,cy:443,fill:'none',stroke:red,'stroke-width':2});
   const box=rect(screen,24,540,342,38,'none',9);
   box.setAttribute('stroke',red);
   return t=>{const wave=(Math.sin(t*3)+1)/2;ring.setAttribute('r',19+8*wave);ring.setAttribute('opacity',1-wave*.9);box.setAttribute('opacity',.5+.4*wave)};
  }
  rect(screen,21,154,108,27);rect(screen,143,154,104,27);
  const time=label(screen,75,175,20),gap=label(screen,195,175,20,red);
  rect(screen,15,238,360,62,'#1b2925',13);
  const zone=label(screen,195,258,13,'#bbcbd5'),cue=label(screen,195,286,22,lime);
  let speed,gear,rev,gas,brake,rpm,throttle,pressure,marker,selection;
  if(i===1){
   rect(screen,22,323,346,23);rect(screen,19,346,157,70);
   rev=rect(screen,30,331,245,9,lime,4);rpm=label(screen,321,340,12);
   speed=label(screen,68,396,49);rect(screen,118,362,39,45,lime,9);gear=label(screen,138,395,28,'#101820');
   for(const y of [376,406]){rect(screen,314,y-21,49,19);rect(screen,214,y-1,149,10,'#364253',4)}
   throttle=rect(screen,214,375,0,10,lime,4);pressure=rect(screen,214,405,0,10,red,4);
   gas=label(screen,340,369,13);brake=label(screen,340,400,13);
  }else{
   rect(screen,272,197,104,38,'#0d1117');speed=label(screen,324,222,13);
   if(i===0)marker=svg(screen,'circle',{r:8,fill:'#49abff',stroke:white,'stroke-width':2.5});
   else{
    selection=rect(screen,24,609,342,50,'#c2ff4012',10);selection.setAttribute('stroke',lime);
    const link=document.createElement('button');link.className='demoLap';link.setAttribute('aria-label',scene.querySelector('.openReview').textContent);link.dataset.view='3';
    scene.querySelector('.tourDevice').append(link);
   }
  }
  return (t,d,v,pedal,turn,call)=>{
   const elapsed=t*1000|0;
   time(Math.floor(elapsed/60000)+':'+String(Math.floor(elapsed/1000)%60).padStart(2,'0')+'.'+String(elapsed%1000).padStart(3,'0'));
   gap('+'+(.16+.06*Math.sin(t*.68)).toFixed(3));
   const g=v>190?5:v>144?4:3;
   zone((uk?'Зона ':'Zone ')+(turn+1));cue(call);
   if(i===1){
    speed(v);gear(g);
    const r=Math.round(v*[0,0,0,52,39,32][g]);
    rev.setAttribute('width',Math.min(250,r/33));rpm(r+(uk?' об/хв':' rpm'));
    const a=Math.max(0,pedal),b=Math.max(0,-pedal);
    gas(a+'%');brake(b+'%');throttle.setAttribute('width',1.49*a);pressure.setAttribute('width',1.49*b);
   }else speed(v+(uk?' км/год · ':' km/h · ')+g);
   if(marker){
    const end=length.findIndex(l=>l>d),start=end-1,f=(d-length[start])/(length[end]-length[start]);
    for(const [k,a] of ['cx','cy'].entries())marker.setAttribute(a,[195,468.5][k]+(coords[start][k]*(1-f)+coords[end][k]*f-[177,139][k])*253/278);
   }
   if(selection)selection.setAttribute('stroke-opacity',.65+.35*Math.sin(3*t));
  };
 });
 let distance=140;
 function paint(dt){
  seconds+=dt;
  let turn=corners.findIndex(c=>c>=distance);
  if(turn<0)turn=0;
  const ahead=(corners[turn]-distance+total)%total;
  const last=(distance-corners[(turn+5)%6]+total)%total;
  const speed=Math.round(110+Math.min(96,last*1.16,ahead*2));
  const slowing=ahead<48&&ahead*2<last*1.16;
  const pedal=slowing?-Math.round(84*Math.min(1,ahead/10)):Math.round(Math.min(100,20+last*2));
  const call=slowing?(uk?'Гальмуй':'Brake'):last<36?(uk?'Газ':'Throttle'):ahead<82?(turn%2?(uk?'Лівий, 110':'Left, 110'):(uk?'Правий, 110':'Right, 110')):(uk?'Повний газ':'Full throttle');
  views[active](seconds,distance,speed,pedal,turn,call);
  distance+=dt*speed*.078;
  if(distance>=total){distance=0;seconds=0}
 }
 const auto=tour.querySelector('#tourAuto');
 let cycling=!!auto&&!reduced.matches, elapsed=0;
 function setCycling(value){
  cycling=value;elapsed=0;
  auto?.setAttribute('aria-pressed',String(value));
 }
 const mobile=matchMedia('(max-width:830px)');
 let hovering=false,gesture=null,ignoreTapUntil=0;
 const bar=tour.querySelector('.tourBar'),hint=tour.querySelector('.tourHint');
 function layout(){
  const anchor=mobile.matches?scenes[active].querySelector('figure'):tour.querySelector('#tour-title');
  if(anchor.nextElementSibling!==bar)anchor.after(bar,hint);
 }
 mobile.addEventListener?.('change',()=>{hovering=false;layout();sync()});
 layout();
 function show(index,back=index<active){
  tour.classList.toggle('reverse',back);
  active=index;layout();
  scenes.forEach((s,i)=>{s.hidden=i!==active;tabs[i].setAttribute('aria-pressed',active===i)});
 }
 setCycling(cycling);
 function sync(){
  clearInterval(timer);prior=performance.now();paint(0);
  play.textContent=playing?'Ⅱ '+play.dataset.stop:'▶ '+play.dataset.start;
  if(visible&&playing&&!document.hidden&&!document.querySelector("#photo-view[open]"))timer=setInterval(()=>{
   const now=performance.now(),dt=(now-prior)/1000;
   prior=now;
   if(cycling&&!hovering&&(!scenes[active].contains(document.activeElement)||bar.contains(document.activeElement))){
    elapsed+=dt;
    if(elapsed>=5){elapsed=0;show((active+1)%scenes.length,false)}
   }
   paint(Math.min(.2,dt));
  },66);
 }
 function hover(on){
  if(hovering===on)return;
  hovering=on;elapsed=0;sync();
 }
 tour.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'&&!mobile.matches)hover(true)});
 tour.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')hover(false)});
 function chooseDot(index,wasCycling){
  const resume=index===active&&!wasCycling;
  if(resume)playing=true;
  setCycling(resume);
  show(index);sync();
 }
 tour.addEventListener('touchstart',e=>{
  gesture=null;ignoreTapUntil=0;
  if(e.target.closest('.tourActions'))return;
  const wasCycling=cycling;
  hovering=false;setCycling(false);
  if(!mobile.matches||e.touches.length!==1)return;
  const dot=e.target.closest('.tourBar [data-view]');
  if(dot||e.target.closest('.tourScene')){
   const {clientX:x,clientY:y}=e.touches[0];
   gesture={x,y,dot,wasCycling};
  }
 },{passive:true});
 tour.addEventListener('touchcancel',()=>{gesture=null},{passive:true});
 tour.addEventListener('touchend',e=>{
  if(!gesture)return;
  const {x,y,dot,wasCycling}=gesture;
  gesture=null;
  const dx=e.changedTouches[0].clientX-x,dy=e.changedTouches[0].clientY-y;
  if(dot){
   if(Math.hypot(dx,dy)<12){
    ignoreTapUntil=performance.now()+450;
    chooseDot(Number(dot.dataset.view),wasCycling);
   }
   return;
  }
  if(Math.abs(dx)<42||Math.abs(dx)<1.5*Math.abs(dy))return;
  ignoreTapUntil=performance.now()+450;
  show((active+(dx<0?1:-1)+scenes.length)%scenes.length,dx>0);sync();
 },{passive:true});
 tour.addEventListener('click',e=>{
  if(e.detail&&performance.now()<ignoreTapUntil){e.preventDefault();e.stopPropagation()}
 },true);
 tour.addEventListener('click',e=>{
  if(mobile.matches){
   const dot=e.target.closest('.tourBar [data-view]');
   if(dot)return chooseDot(Number(dot.dataset.view),cycling);
   setCycling(false);
  }
  if(e.target.closest('.tourLine'))setCycling(false);
  const target=e.target.closest('[data-view]');if(!target)return;
  setCycling(false);show(Number(target.dataset.view));
  if(!target.closest('.tourBar')){tabs[active].focus({preventScroll:true});tour.scrollIntoView({block:'start'})}
  sync();
 });
 if(auto)auto.onclick=()=>{
  setCycling(!cycling);
  if(cycling)playing=true;
  sync();
 };
 play.onclick=()=>{playing=!playing;sync()};
 document.addEventListener('visibilitychange',sync);
 const zoom=document.getElementById('photo-view');
 if(zoom)new MutationObserver(sync).observe(zoom,{attributes:true,attributeFilter:['open']});
 reduced.addEventListener?.('change',()=>{playing=!reduced.matches;setCycling(!!auto&&playing);sync()});
 if('IntersectionObserver' in window)new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(tour);
 else visible=true;
 sync();
})();
