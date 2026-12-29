'use strict';
// Bootstrap is scoped to the open remote. Keep the original controls and their state.
window.ApexControls=(()=>{
 const q=id=>document.getElementById(id);
 const root=q('raceSettings'),body=q('panelBody'),find=q('findSettings');
 const field=q('searchField'),search=q('searchSettings'),matches=q('matches');
 const icons={
  team:'M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2 M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 1 0 0 7 M16 4a3.5 3.5 0 0 1 0 6 M18 14q4 1 3 6',
  sound:'M4 10h4l5-5v14l-5-5H4Z M16 9q3 3 0 6 M19 6q6 6 0 12',
  screen:'M3 4h18v13H3Z M9 21h6 M12 17v4',
  coach:'M3 17a10 10 0 1 1 18 0 M12 14l5-6 M14 16a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  timer:'M4 14a8 8 0 1 0 16 0 8 8 0 0 0-16 0 M12 10v4l3 1 M10 2h4 M12 2v3 M20 5l-2 2',
  radio:'M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4',
  track:'M5 21V4q4-2 7 0t8 0v10q-4 2-8 0t-7 0',
  settings:'M3 7h6m4 0h8M3 17h11m4 0h3 M9 5h4v4H9Z M14 15h4v4h-4Z'
 };
 const decorate=node=>{
  const selectors='button,input,select,h3[data-icon]';
  const list=[...node.querySelectorAll(selectors)];
  if(node.matches(selectors))list.push(node);
  for(const el of list){
   if(el.tagName==='H3'){
    if(!el.querySelector('svg')&&icons[el.dataset.icon])el.insertAdjacentHTML('afterbegin',
      '<svg width="21" height="21" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[el.dataset.icon]+'"/></svg>');
   }else if(el.matches('button'))el.classList.add('btn');
   else if(el.matches('select'))el.classList.add('form-select');
   else if(el.type==='checkbox'){
    el.classList.add('form-check-input');
    el.closest('label')?.classList.add('form-switch');
   }else if(el.type==='range')el.classList.add('form-range');
   else if(!['radio','file','hidden'].includes(el.type))el.classList.add('form-control');
  }
 };
 const observer=new MutationObserver(changes=>{
  for(const c of changes)for(const el of c.addedNodes)if(el.nodeType===1)decorate(el);
 });
 function hide(){
  search.hidden=true;find.setAttribute('aria-expanded','false');
  field.value='';matches.replaceChildren();
 }
 function results(){
  const term=field.value.trim().toLowerCase().replace(/реакци[яию]|реакці[яію]/g,'реакц');
  matches.replaceChildren();
  if(!term)return;
  const seen=new Set();
  for(const el of body.querySelectorAll('h3,summary,label,button')){
   const page=el.closest('#audioPage,#racePage,#coachPage');
   if(!page||el.closest('[hidden]')&&el.closest('[hidden]')!==page||el.closest('#voiceJournal,#rawFiles,#diagnostics ol,[data-economy]'))continue;
   const copy=el.cloneNode(true);
   copy.querySelectorAll('select,output,svg').forEach(n=>n.remove());
   const text=copy.textContent.trim().replace(/\s+/g,' ');
   const aliases={discordControl:'ps5 дискорд discord',volume:'громкость гучність volume',rate:'темп скорость речи швидкість мовлення speech speed',
    coachProgress:'скорость стабильность швидкість стабільність speed consistency',uiLanguage:'язык мова language',
    serviceVoice:'топливо бензин шины пальне шини fuel tyres tires',strategyEnabled:'план пит питстоп піт пітстоп pit pitstop strategy'};
   const key=el.querySelector('input,select')?.id||el.parentElement.id;
   if(!(text+' '+(aliases[key]||'')).toLowerCase().includes(term)||seen.has(text)||el.matches('#config>summary'))continue;
   seen.add(text);
   const link=document.createElement('button');
   const tab=root.querySelector('[aria-controls="'+page.id+'"]');
   link.textContent=tab.textContent+'  ›  '+text;
   link.onclick=()=>{
    hide();tab.click();
    for(let n=el;n&&n!==body;n=n.parentElement)if(n.tagName==='DETAILS')n.open=true;
    const temporary=el.tabIndex<0&&!el.hasAttribute('tabindex');
    if(temporary)el.tabIndex=-1;
    el.focus({preventScroll:true});
    if(temporary)el.removeAttribute('tabindex');
    el.scrollIntoView({block:'center'});
   };
   matches.append(link);
  }
  if(!seen.size)matches.textContent=HomecatLocale.translate('Ничего не найдено');
 }
 field.oninput=results;
 find.onclick=()=>{
  if(!search.hidden)return hide();
  search.hidden=false;find.setAttribute('aria-expanded','true');field.focus();
 };
 root.addEventListener('cancel',e=>{if(!search.hidden){e.preventDefault();e.stopImmediatePropagation();hide();find.focus()}});
 root.querySelector('.panelTabs').addEventListener('click',hide);
 return {
  open(){
   decorate(root);
   observer.observe(body,{subtree:true,childList:true});
  },
  close(){observer.disconnect();hide()}
 };
})();
