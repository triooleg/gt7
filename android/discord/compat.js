'use strict';
// The emulator and some phones ship an older System WebView. Only define missing
// APIs. This prelude is also loaded by mp3-worker.js, in a separate JS realm.
(()=>{
 const define=(target,name,value)=>{
  if(!(name in target))Object.defineProperty(target,name,{configurable:true,writable:true,value});
 };
 define(Object,'hasOwn',(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key));
 function at(n){
  const i=Math.trunc(Number(n))||0;
  return this[i>=0?i:this.length+i];
 }
 define(Array.prototype,'at',at);
 define(Object.getPrototypeOf(Uint8Array.prototype),'at',at);
 define(String.prototype,'at',at);
 define(String.prototype,'replaceAll',function(search,replacement){
  if(search instanceof RegExp){
   if(!search.global)throw new TypeError('Expected global RegExp');
   return String(this).replace(search,replacement);
  }
  const pattern=String(search).replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&');
  return String(this).replace(new RegExp(pattern,'g'),replacement);
 });
 if(typeof AbortSignal!=='undefined'&&typeof AbortController!=='undefined'){
  define(AbortSignal,'timeout',ms=>{
   const controller=new AbortController();
   setTimeout(()=>controller.abort(new DOMException('Time limit exceeded','TimeoutError')),ms);
   return controller.signal;
  });
 }
 if(typeof document==='undefined')return;
 for(const type of [Element,Document,DocumentFragment])define(type.prototype,'replaceChildren',function(...items){
  const fragment=document.createDocumentFragment();
  fragment.append(...items);
  while(this.firstChild)this.removeChild(this.firstChild);
  this.appendChild(fragment);
 });
 const missingInert=!('inert' in HTMLElement.prototype);
 if(missingInert){
  Object.defineProperty(HTMLElement.prototype,'inert',{
   configurable:true,get(){return this.hasAttribute('inert')},
   set(value){if(value)this.setAttribute('inert','');else this.removeAttribute('inert')}
  });
  document.addEventListener('focusin',event=>{
   if(event.target.closest('[inert]')&&!event.target.closest('dialog[open]'))event.target.blur();
  },true);
  document.addEventListener('click',event=>{
   if(event.target.closest('[inert]')&&!event.target.closest('dialog[open]')){event.preventDefault();event.stopImmediatePropagation()}
  },true);
 }
 // Dialog is normally present in Chromium. This branch supports older vendor builds.
 const dialogs=typeof HTMLDialogElement==='undefined'?null:HTMLDialogElement.prototype;
 const missingDialog=!dialogs||!dialogs.showModal;
 if(missingDialog){
  const stack=[];
  const init=el=>{
   if(el.showModal)return;
   if(!('open' in el))Object.defineProperty(el,'open',{get(){return this.hasAttribute('open')}});
   el.showModal=function(){
    if(this.open)return;
    stack.push([this,document.activeElement]);this.setAttribute('open','');this.setAttribute('aria-modal','true');
    this.style.cssText+=';position:fixed;top:0;bottom:0;left:0;right:0;margin:auto;box-shadow:0 0 0 200vmax #000a;z-index:'+(12000+stack.length);
    const focus=this.querySelector('[autofocus],button:not([disabled])');if(focus)focus.focus();
   };
   el.close=function(value){
    if(!this.open)return;
    const index=stack.findIndex(entry=>entry[0]===this);
    const previous=index>=0?stack.splice(index,1)[0][1]:null;
    this.removeAttribute('open');this.removeAttribute('aria-modal');
    if(value!==undefined)this.returnValue=value;
    this.dispatchEvent(new Event('close'));
    if(previous&&previous.isConnected)previous.focus();
   };
  };
  if(dialogs)init(dialogs);
  else{
   // Limit the fallback accessors to actual dialog instances.
   const upgrade=()=>document.querySelectorAll('dialog').forEach(init);
   new MutationObserver(upgrade).observe(document,{childList:true,subtree:true});
   upgrade();
  }
  document.addEventListener('keydown',e=>{
   if(e.key!=='Escape'||!stack.length)return;
   const top=stack[stack.length-1][0];
   if(top.dispatchEvent(new Event('cancel',{cancelable:true})))top.close();
  });
 }
 const css=document.createElement('style');
 if(missingInert)css.textContent+='[inert]{pointer-events:none!important}';
 if(missingDialog)css.textContent+='dialog:not([open]){display:none!important}';
 if(!CSS.supports('height','100dvh'))css.textContent+=
  '#raceSettings[open]{position:fixed!important;top:0!important;right:0!important;bottom:0!important;left:0!important;height:100vh!important;max-height:100vh!important;margin:0 auto!important}#historyDialog{max-height:94vh}'+
  '#showcase29{height:100vh}#voiceLog,#raceSettings #searchSettings{max-height:38vh}';
 if(!CSS.supports('selector(:is(a,b))'))css.textContent+=
  '#panelBody #config,#panelBody #training{padding:0;margin:0;border:0;background:none}'+
  '#panelBody .teamCard,#panelBody #discordControl,#panelBody #racePage>details{background:#191f28;border:1px solid #303844;border-radius:16px;padding:12px}'+
  '#panelBody select,#panelBody input{max-width:100%;min-width:0}';
 if(css.textContent)(document.head||document.documentElement).appendChild(css);
 if(CSS.supports('inset','0')&&CSS.supports('height','100dvh')&&CSS.supports('selector(:is(a,b))'))return;
 // The race dashboard has an isolated shadow stylesheet. Preserve the original
 // views and their orientation queries, correcting unsupported units/selectors.
 const update=host=>{
  if(!host.shadowRoot)return;
  const root=host.shadowRoot;
  if(!root.querySelector('main #raceVoice'))return;
  for(const style of root.querySelectorAll('style')){
   let s=style.textContent;
   if(!CSS.supports('inset','0'))s=s.replace(/\binset:0;/g,'top:0;right:0;bottom:0;left:0;')
     .replace(/\binset:max\([^;]+;/g,'top:1vh;right:2vw;bottom:1vh;left:2vw;');
   if(!CSS.supports('height','100dvh'))s=s.replace(/(\d)dvh\b/g,'$1vh');
   if(!CSS.supports('selector(:is(a,b))')){
    s=s.replace(/([^{}]*:is\([^{}]*?)\{/g,(_,selector)=>{
     let selectors=[selector];
     for(let depth=0;depth<3;depth++){
      selectors=selectors.flatMap(row=>{
       const group=/:is\(([^()]+)\)/.exec(row);
       return group?group[1].split(',').map(part=>row.replace(group[0],part)):row;
      });
     }
     return selectors.join(',')+'{';
    });
   }
   if(!CSS.supports('inset','0')&&!s.includes('/*gap83*/'))s+='/*gap83*/#raceVoice{margin-right:6px}.apexBrand img{margin-right:6px}';
   if(s!==style.textContent)style.textContent=s;
  }
 };
 const launch=()=>{
  for(const host of document.querySelectorAll('body>div'))update(host);
  new MutationObserver(rows=>{
   for(const row of rows)for(const node of row.addedNodes)if(node.nodeType===1)update(node);
  }).observe(document.body,{childList:true});
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',launch,{once:true});
 else launch();
})();
