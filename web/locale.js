'use strict';
// Translate the presentation only. Guide keys, telemetry and speech stay independent.
window.HomecatLocale=(()=>{
 const entries=new Map(), originals=new WeakMap(), attrs=['aria-label','title','placeholder','data-state','aria-valuetext'];
 const norm=s=>s.replace(/\s+/g,' ').trim().toLowerCase();
 let uk=false, pattern, roots, observer;
 function add(lines){
   for(const row of lines.split('\n')){
     if(!row.trim())continue;
     const [ru,ua]=row.split('|').map(s=>s.trim());
     if(!ru||!ua)throw Error('Invalid translation: '+row);
     entries.set(norm(ru),ua);
   }
   pattern=null;
 }
 const escape=s=>s.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&').replace(/ /g,'\\s+');
 function lookup(s){
   let result=entries.get(norm(s));
   if(result===result.toUpperCase()&&s.toUpperCase()!==s)result=result[0]+result.slice(1).toLowerCase();
   if(s.toUpperCase()===s&&s.length>1)return result.toUpperCase();
   if(s[0]!==s[0].toUpperCase()&&result[1]!==result[1]?.toUpperCase())return result[0].toLowerCase()+result.slice(1);
   if(/[А-ЯЁ]/.test(s[0]))return result[0].toUpperCase()+result.slice(1);
   return result;
 }
 function translate(s){
   if(!uk||!/[а-яё]/i.test(s))return s;
   if(entries.has(norm(s)))return s.replace(/\S[\s\S]*\S|\S/u,lookup);
   if(!pattern){
     const keys=[...entries.keys()].sort((a,b)=>b.length-a.length).map(escape);
     pattern=new RegExp('(?<!\\p{L})(?:'+keys.join('|')+')(?!\\p{L})','giu');
   }
   return s.replace(pattern,lookup);
 }
 // Retain the source per node. Two Russian labels may have the same translation.
 const aliases=new Set();
 function alias(value){
   if(value&&/[а-яё]/i.test(value))aliases.add(value);
   return value;
 }
 function caption(source,el){
   if(!aliases.size||!el?.matches('#identity,#vehicle,#name,#profileName,#ref,#wheelInfo,#cornerTrack,#list>button'))return translate(source);
   let parts=[source];
   for(const name of aliases){
     if(!source.includes(name))continue;
     parts=parts.flatMap(p=>typeof p==='string'?p.split(name).flatMap((v,i)=>i?[{name},v]:[v]):[p]);
   }
   return parts.map(p=>typeof p==='string'?translate(p):p.name).join('');
 }
 function localize(node,attr){
   const current=attr?node.getAttribute(attr):node.data;
   if(!current)return;
   const data=originals.get(node),slot=attr||'text',previous=data?.[slot];
   const source=previous?.out===current?previous.source:current;
   let out=source;
   if(uk){
     if(!attr&&source.trim()==='С'&&node.parentElement?.querySelector('#analysisFrom'))out='З ';
     else if(!attr&&source.trim()==='По'&&node.parentElement?.querySelector('#analysisTo'))out='До ';
     else out=caption(source,attr?node:node.parentElement);
   }
   if(out===current)return;
   const record=data||{};
   record[slot]={source,out};
   originals.set(node,record);
   if(attr)node.setAttribute(attr,out);
   else node.data=out;
 }
 function visit(node){
   if(node.nodeType===3){
     if(!node.parentElement?.closest('script,style,textarea,[translate="no"]'))localize(node);
     return;
   }
   if(node.nodeType!==1&&node.nodeType!==11)return;
   if(node.nodeType===1){
     if(node.matches('script,style,textarea,[translate="no"]'))return;
     for(const attr of attrs)if(node.hasAttribute(attr))localize(node,attr);
   }
   for(let child=node.firstChild;child;child=child.nextSibling)visit(child);
 }
 function observe(){
   if(uk)for(const root of roots)observer.observe(root,{childList:true,subtree:true,characterData:true,
     attributes:true,attributeFilter:attrs});
 }
 function update(records){
   observer.disconnect();
   try{
     for(const r of records){
       if(r.type==='childList'){
         for(const n of r.addedNodes)if(n.isConnected)visit(n);
       }else if(r.type==='attributes')localize(r.target,r.attributeName);
       else visit(r.target);
     }
   }finally{observe()}
 }
 function set(value){
   observer.disconnect();
   uk=value==='uk';
   document.documentElement.lang=uk?'uk':'ru';
   for(const picker of document.querySelectorAll('[data-ui-language]'))picker.value=uk?'uk':'ru';
   for(const root of roots)visit(root);
   observe();
 }
 function start(shadow){
   roots=[document.documentElement,shadow];
   observer=new MutationObserver(update);
   let language='ru';
   try{language=localStorage.getItem('uiLanguage')}catch{}
   set(language);
   for(const picker of document.querySelectorAll('[data-ui-language]')){
     picker.onchange=()=>{
       set(picker.value);
       try{localStorage.setItem('uiLanguage',picker.value)}catch{}
     };
   }
 }
 function write(el,value){
   const text=String(value);
   if(el.textContent!==text&&!(uk&&el.firstChild&&originals.get(el.firstChild)?.text?.source===text))
     el.textContent=text;
 }
 function attach(root){
   roots.push(root);
   visit(root);
   observe();
 }
 return {add,start,translate,write,alias,attach};
})();
