'use strict';

// Keep each live control (including its handlers and current selection). The
// legacy dashboard and the server player use the original tree outside the dialog.
window.TeamPanel=(()=>{
 const byId=id=>document.getElementById(id);
 const label=id=>byId(id).closest('label');
 const undo=[];
 HomecatLocale.add(`
Профили заезда|Профілі заїзду
Квалификация · скорость, только важное|Кваліфікація · швидкість, лише важливе
Гонка · стабильность, 60 с|Гонка · стабільність, 60 с
Тренировка · скорость, 35 с|Тренування · швидкість, 35 с
Выносливость · стабильность, 120 с|Витривалість · стабільність, 120 с
Применить режим|Застосувати режим
Сменить режим можно на паузе или после финиша|Змінити режим можна на паузі або після фінішу
Сохраняются настройки темпа, сводок, шин и топлива, реакции и времени команд. Загрузка вручную.|Зберігаються налаштування темпу, зведень, шин і пального, реакції та часу команд. Завантаження вручну.
Сохранить для этой пары|Зберегти для цієї пари
Загрузить профиль|Завантажити профіль
Удалить профиль|Видалити профіль
Перейти в Discord и подтвердить настройки|Перейти в Discord і підтвердити налаштування
Громкость и эффекты|Гучність та ефекти
Сводки инженера|Зведення інженера
Интервал задаёт, как часто инженер может говорить на прямой. Перед поворотом он уступает слово тренеру.|Інтервал визначає, як часто інженер може говорити на прямій. Перед поворотом він поступається словом тренеру.
Экран и язык|Екран і мова
Режим тренировки|Режим тренування
Время команд|Час команд
Работа над поворотами|Робота над поворотами
`);
 function move(parent,...nodes){
  for(const node of nodes){
   if(!node)continue;
   const slot=document.createComment('panel');
   node.before(slot);
   parent.append(node);
   undo.push(()=>slot.replaceWith(node));
  }
 }
 function create(parent,tag,className,text){
  const node=document.createElement(tag);
  if(className)node.className=className;
  if(text)node.textContent=text;
  parent.append(node);
  undo.push(()=>node.remove());
  return node;
 }
 function card(parent,part,icon,title){
  const box=create(parent,'section','teamCard');
  box.dataset.part=part;
  if(title?.tagName==='H3'){
   move(box,title);
   const existingIcon=title.querySelector('svg');
   title.dataset.icon=icon;
   undo.push(()=>{
    delete title.dataset.icon;
    if(!existingIcon)title.querySelector(':scope > svg[aria-hidden="true"]')?.remove();
   });
  }else{
   const heading=create(box,'h3');
   heading.dataset.icon=icon;
   if(typeof title==='string')heading.textContent=title;
   else move(heading,title);
  }
  return box;
 }
 function audio(){
  const config=byId('config');
  // Discord maintains its own disclosure and route status. Its observer
  // prepends the disclosure to audioPage when the dialog opens.
  const roles=byId('roleControls');
  const voiceStatus=config.querySelector('#voiceHelp + [role=status]');
  const team=card(config,'voices','team',byId('roleTitle'));
  move(team,roles);
  const engineer=create(roles,'div');
  move(engineer,label('engineerRole'),byId('engineerVoice'));
  for(const row of roles.querySelectorAll(':scope > div')){
   row.classList.add('teamRole');
   undo.push(()=>row.classList.remove('teamRole'));
  }
  move(roles,byId('roleHelp'));
  move(team,byId('roleMix'));
  // Keep the associated engineer label for the select's accessible name.
  // The visible row already carries the role name next to the switch.
  const preview=config.querySelector('.voices');
  const caption=preview.querySelector('label[for=engineerVoice]');
  const holder=create(team,'span');
  holder.hidden=true;
  move(holder,caption);
  move(preview,byId('speechChoice'),byId('listenVoice'));
  move(team,preview,byId('voiceHelp'),voiceStatus);

  const sound=card(config,'sound','sound','Громкость и эффекты');
  move(sound,label('volume'),label('rate'),label('radioEffect'),label('radioBeep'),
       label('backgroundVoice'),byId('radioStatus'));
  const reports=card(config,'reports','radio','Сводки инженера');
  move(reports,label('important'),label('serviceVoice'),label('detail29'),label('frequency29'));
  create(reports,'p','teamHelp','Интервал задаёт, как часто инженер может говорить на прямой. Перед поворотом он уступает слово тренеру.');
  const screen=card(config,'screen','screen','Экран и язык');
  move(screen,label('uiLanguage'),byId('cockpit'));
  // Keep the old troubleshooting hint with the speaker test, out of the
  // role picker. The screen-lock and Discord statuses remain visible above.
  const hint=config.querySelector(':scope > p:not([id])');
  if(hint)move(byId('cockpit'),hint);
 }
 function coach(){
  const training=byId('training'),page=byId('coachPage');
  const mode=card(training,'mode','coach','Режим тренировки');
  move(mode,byId('coachStart'),byId('trainingState'),byId('modeCard'),byId('adaptiveStatus'));
  const timing=card(training,'timing','timer','Время команд');
  move(timing,training.querySelector(':scope > p'),byId('autoReaction').closest('details'));
  const reference=card(training,'reference','track','Мои ориентиры');
  move(reference,byId('profileName').closest('details'),byId('idealPanel'));
  move(card(page,'corners','settings','Работа над поворотами'),byId('cornerView'));
  const weather=byId('weather');
  move(card(page,'weather','track',weather.querySelector('h3')),weather);
 }
 function restore(){
  while(undo.length)undo.pop()();
 }
 function mount(){
  if(undo.length)return;
  audio();
  coach();
 }
 return {mount,restore};
})();
