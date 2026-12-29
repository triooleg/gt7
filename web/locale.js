'use strict';
// Translate the presentation only. Guide keys, telemetry and speech stay independent.
window.HomecatLocale=(()=>{
 const ukrainian=new Map(),english=new Map(), originals=new WeakMap(), attrs=['aria-label','title','placeholder','data-state','aria-valuetext'];
 const norm=s=>s.replace(/\s+/g,' ').trim().toLowerCase();
 let language='ru',entries=ukrainian,pattern,roots,observer;
 const patterns=new Map();
 function add(lines,table=ukrainian){
   for(const row of lines.split('\n')){
     if(!row.trim())continue;
     const [ru,ua]=row.split('|').map(s=>s.trim());
     if(!ru||!ua)throw Error('Invalid translation: '+row);
     table.set(norm(ru),ua);
   }
   patterns.delete(table);if(table===entries)pattern=null;
 }
 const escape=s=>s.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&').replace(/ /g,'\\s+');
 function lookup(s){
   let result=entries.get(norm(s));
   if(language==='en'&&(s.length<=2||['rpm','km/h','MiB','GiB','KiB','Hz','L/s'].includes(result)))return result;
   if(result===result.toUpperCase()&&s.toUpperCase()!==s)result=result[0]+result.slice(1).toLowerCase();
   if(s.toUpperCase()===s&&s.length>1)return result.toUpperCase();
   if(s[0]!==s[0].toUpperCase()&&result[1]!==result[1]?.toUpperCase())return result[0].toLowerCase()+result.slice(1);
   if(/[А-ЯЁ]/.test(s[0]))return result[0].toUpperCase()+result.slice(1);
   return result;
 }
 function translate(s){
   if(language==='ru'||!/[а-яёіїє]/i.test(s))return s;
   if(language==='en')s=s.replace(/(\d),(?=\d)/g,'$1.');
   if(entries.has(norm(s)))return s.replace(/\S[\s\S]*\S|\S/u,lookup);
   if(!pattern)pattern=patterns.get(entries);
   if(!pattern){
     const keys=[...entries.keys()].sort((a,b)=>b.length-a.length).map(escape);
     pattern=new RegExp('(?<!\\p{L})(?:'+keys.join('|')+')(?!\\p{L})','giu');
     patterns.set(entries,pattern);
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
   if(language!=='ru'){
     if(!attr&&source.trim()==='С'&&node.parentElement?.querySelector('#analysisFrom'))out=language==='en'?'From ':'З ';
     else if(!attr&&source.trim()==='По'&&node.parentElement?.querySelector('#analysisTo'))out=language==='en'?'To ':'До ';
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
   if(language!=='ru')for(const root of roots)observer.observe(root,{childList:true,subtree:true,characterData:true,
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
   language=['en','uk'].includes(value)?value:'ru';
   entries=language==='en'?english:ukrainian;
   pattern=patterns.get(entries);
   document.documentElement.lang=language;
   for(const picker of document.querySelectorAll('[data-ui-language]'))picker.value=language;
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
   if(el.textContent!==text&&!(language!=='ru'&&el.firstChild&&originals.get(el.firstChild)?.text?.source===text))
     el.textContent=text;
 }
 function attach(root){
   roots.push(root);
   visit(root);
   observe();
 }
 function choose(ru,uk){
   return language==='uk'?uk:language==='en'?translate(ru):ru;
 }
 return {add,addEnglish:lines=>add(lines,english),start,translate,choose,write,alias,attach};
})();
