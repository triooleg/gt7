'use strict';
const words = {
  editPassword:['Змінити пароль панелі','Change panel password'],
  currentPassword:['Поточний пароль','Current password'],
  newPassword:['Новий пароль','New password'],
  confirmation:['Повтори новий пароль','Confirm new password'],
  save:['Зберегти','Save'],
  requirements:['Від 12 до 128 друкованих символів. Після зміни пароля потрібно знову увійти на всіх пристроях.',
    'Use 12–128 printable characters. You will need to sign in again on every device.'],
  changed:['Пароль змінено. Увійди з новим паролем.','Password changed. Sign in with your new password.'],
  wrong_password:['Неправильний поточний пароль.','Incorrect current password.'],
  invalid_password:['Вибери інший пароль із 12–128 друкованих символів.','Choose a different password with 12–128 printable characters.'],
  mismatch:['Нові паролі не збігаються.','New passwords do not match.'],
  saveFailed:['Не вдалося змінити пароль. Спробуй пізніше.','Password change failed. Try again later.'],
  title:['Гоночний інженер','Race engineer'],
  password:['Пароль панелі Linux','Linux control panel password'],
  login:['Увійти','Sign in'], logout:['Вийти','Sign out'],
  wait:['З’єднання…','Connecting…'],
  start:['Запустити сервер','Start server'], stop:['Зупинити сервер','Stop server'],
  refresh:['Оновити','Refresh'], updated:['Оновлено','Updated'],
  history:['Історія заїздів','Session history'], sessions:['Заїзди','Sessions'],
  laps:['Завершені кола','Completed laps'], activity:['Остання активність','Last activity'],
  database:['База даних','Database'], backup:['Резервні копії','Backups'],
  resources:['Ресурси Linux','Linux resources'], uptime:['Час роботи','Uptime'],
  cpu:['Процесор','CPU'], memory:['Пам’ять','Memory'], free:['Вільно на диску','Free disk space'],
  total:['Обсяг диска','Disk capacity'], days:['д','d'], hours:['год','h'], minutes:['хв','min'],
  seconds:['с','s'], running:['Сервер працює','Server running'],
  stopped:['Сервер зупинено','Server stopped'], starting:['Сервер запускається','Server starting'],
  restarting:['Сервер перезапускається','Server restarting'],
  unavailable:['Стан сервера невідомий','Server status unavailable'],
  unhealthy:['Сервер не відповідає на перевірку','Server health check failed'],
  disabled:['Приймання телеметрії та голосові підказки вимкнено.','Telemetry and voice cues are off.'],
  driving:['Триває заїзд.','Session in progress.'],
  idle:['Немає активного заїзду.','No active session.'],
  unknown:['Стан заїзду невідомий.','Session status unavailable.'],
  confirm:['Зупинити сервер Linux?','Stop the Linux server?'],
  warning:['Телеметрія та підказки вимкнуться. Панель керування залишиться доступною.',
    'Telemetry and voice cues will stop. This control panel will stay available.'],
  cancel:['Скасувати','Cancel'], busy:['Зміна стану…','Changing server state…'],
  unauthorized:['Перевір пароль і спробуй ще раз.','Check your password and try again.'],
  expired:['Увійди знову, щоб керувати сервером.','Sign in again to control the server.'],
  forbidden:['Доступ заборонено. Відкрий панель у локальній мережі.','Access denied. Open the panel on your local network.'],
  rate_limit:['Забагато спроб. Спробуй пізніше.','Too many attempts. Try again later.'],
  invalid:['Перевір дані й спробуй ще раз.','Check your input and try again.'],
  network:['Немає зв’язку з панеллю. Перевір мережу.','Control panel unreachable. Check your connection.'],
  failed:['Не вдалося виконати запит. Перевір стан сервера.','Request failed. Check the server status.']
};
const el = id => document.getElementById(id);
const panel = document.querySelector('article');
const modal = document.querySelector('dialog[aria-labelledby="confirm-heading"]');
const passwordDialog = el('passwordDialog');
let locale=document.documentElement.lang;
try { const saved=localStorage.getItem('apexLinuxLang'); if (['uk','en'].includes(saved)) locale=saved; } catch {}
const t = key => (Object.prototype.hasOwnProperty.call(words,key)?words[key]:words.failed)[locale==='en'?1:0];
const set = (key,value) => { el(key).textContent=value; };
const num = n => n.toLocaleString(locale,{maximumFractionDigits:1});
const bytes = n => {
  if (!Number.isFinite(n)||n<0) return '—';
  const i=Math.min(4,Math.floor(Math.log(Math.max(1,n))/Math.log(1024)));
  return num(n/1024**i)+' '+['B','KiB','MiB','GiB','TiB'][i];
};
function duration(seconds) {
  if (!Number.isFinite(seconds)||seconds<0) return '—';
  const segment=(n,key)=>Math.floor(n)+' '+t(key);
  if (seconds>=86400) return segment(seconds/86400,'days')+' '+segment(seconds%86400/3600,'hours');
  if (seconds>=3600) return segment(seconds/3600,'hours')+' '+segment(seconds%3600/60,'minutes');
  if (seconds>=60) return segment(seconds/60,'minutes');
  return segment(seconds,'seconds');
}
let data=null, updated=null, error='', pending='', timer, authenticated=false;
function render() {
  document.documentElement.lang=locale;
  el('language').lang=locale==='uk'?'en':'uk';
  set('language',locale==='uk'?'EN':'УКР');
  document.querySelectorAll('[data-key]').forEach(n=>{ n.textContent=t(n.dataset.key); });
  set('error',error?t(error):'');
  el('error').hidden=!error;
  panel.hidden=el('logout').hidden=!authenticated;
  el('login').hidden=authenticated||(!error&&pending==='status');
  el('waiting').hidden=authenticated||!el('login').hidden;
  el('login').querySelector('button').disabled=!!pending;
  el('refresh').disabled=el('logout').disabled=!!pending;
  el('editPassword').disabled=!!pending;
  if (!authenticated) return;
  const s=data||{};
  const state=!data?'unavailable':s.busy?'busy':s.running&&s.health==='unhealthy'?'unhealthy':
    s.running&&s.health==='starting'?'starting':s.state;
  set('status',t(state));
  el('status').dataset.level=({running:'ok',unavailable:'error',unhealthy:'error',stopped:'off'})[state]||'';
  const active=s.activeRun===true?'driving':s.activeRun===false?'idle':'unknown';
  set('detail',state==='stopped'?t('disabled'):s.running?t(active):'');
  set('warning',t(active)+' '+t('warning'));
  set('version',s.version?' · v'+String(s.version).replace(/^v/,''):'');
  const action=el('action');
  action.classList.toggle('danger',s.running===true);
  action.disabled=!!pending||!!s.busy||!['running','stopped','unhealthy','restarting','starting'].includes(state);
  set('action',pending==='start'||pending==='stop'?t('busy'):t(s.running?'stop':'start'));
  set('updated',updated?t('updated')+' '+updated.toLocaleTimeString(locale):'—');
  for(const key of ['sessions','laps'])set(key,Number.isFinite(s[key])?num(s[key]):'—');
  set('activity',s.lastActivity?new Date(s.lastActivity*1000).toLocaleString(locale,
    {year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—');
  set('database',bytes(s.databaseBytes));
  set('backup',bytes(s.backupBytes));
  set('uptime',duration(s.uptimeSeconds));
  set('cpu',Number.isFinite(s.cpuPercent)?num(s.cpuPercent)+'%':'—');
  set('memory',bytes(s.memoryBytes)+(s.memoryLimitBytes&&Number.isFinite(s.memoryBytes)?' / '+bytes(s.memoryLimitBytes):''));
  set('free',bytes(s.diskFreeBytes));
  set('total',bytes(s.diskTotalBytes));
}
function schedule(){
  clearTimeout(timer);
  if (authenticated&&!document.hidden&&!modal.open&&!passwordDialog.open) timer=setTimeout(()=>request('status'),(data?.busy||['starting','restarting'].includes(data?.state))?2500:10000);
}
async function api(path,body){
  const controller=new AbortController();
  const limit=setTimeout(()=>controller.abort(),path==='stop'?65000:30000);
  try {
    const options={credentials:'same-origin',cache:'no-store',redirect:'error',
      signal:controller.signal,headers:{'X-Apex-Request':'1'}};
    if(path!=='status'){
      options.method='POST';
      options.headers['Content-Type']='application/json';
      options.body=JSON.stringify(body||{});
    }
    const response=await fetch('/api/'+path,options);
    const json=await response.json();
    if(!response.ok||!json.ok)throw new Error(json.error||'failed');
    return json;
  } finally { clearTimeout(limit); }
}
async function request(path,body){
  if (pending) return;
  clearTimeout(timer);
  pending=path;
  if(path==='login')el('changed').hidden=true;
  error='';
  render();
  try {
    if(path==='login'){
      await api('login',body);
      authenticated=true;
      path='status';
    }
    const result=await api(path);
    authenticated=path!=='logout';
    data=authenticated?result:null;
    updated=authenticated?new Date():null;
  } catch (e) {
    if(e.message==='unauthorized'){
      error=path==='login'?'unauthorized':authenticated?'expired':'';
      authenticated=false;
    }else error=Object.prototype.hasOwnProperty.call(words,e.message)?e.message:'network';
    data=updated=null;
  } finally {
    pending='';
    render();
    schedule();
  }
}
el('login').onsubmit=event=>{
  event.preventDefault();
  const password=el('password').value;
  el('password').value='';
  request('login',{password});
};
el('language').onclick=()=>{
  locale=locale==='uk'?'en':'uk';
  try { localStorage.setItem('apexLinuxLang',locale); } catch {}
  render();
};
el('refresh').onclick=()=>request('status');
el('logout').onclick=()=>request('logout');
el('action').onclick=()=>{
  if(!data||pending)return;
  if(!data.running){request('start');return;}
  clearTimeout(timer);
  modal.showModal();
};
modal.onclose=schedule;
el('cancel').onclick=()=>modal.close();
el('stop').onclick=()=>{modal.close();request('stop');};
el('editPassword').onclick=()=>{
  clearTimeout(timer);
  passwordDialog.showModal();
};
el('dismiss').onclick=()=>passwordDialog.close();
passwordDialog.oncancel=e=>{ if(pending)e.preventDefault(); };
passwordDialog.onclose=()=>{
  el('passwordForm').reset();
  el('passwordError').hidden=true;
  refresh();
};
function passwordError(message,field) {
  set('passwordError',t(message));
  el('passwordError').hidden=false;
  el(field).focus();
}
el('passwordForm').onsubmit=async event=>{
  event.preventDefault();
  if(pending)return;
  const currentPassword=el('currentPassword').value;
  const newPassword=el('newPassword').value;
  const length=Array.from(newPassword).length;
  if(length<12||length>128||currentPassword===newPassword)return passwordError('invalid_password','newPassword');
  if(newPassword!==el('confirmation').value)return passwordError('mismatch','confirmation');
  pending='password';
  el('save').disabled=el('dismiss').disabled=true;
  el('passwordError').hidden=true;
  try {
    await api('password',{currentPassword,newPassword});
    error='';
    el('changed').hidden=false;
  } catch(e) {
    if(e.message==='unauthorized')error='expired';
    else {
      if(e.message==='wrong_password')el('currentPassword').value='';
      const msg=e.message==='unavailable'?'saveFailed':Object.prototype.hasOwnProperty.call(words,e.message)?e.message:'network';
      return passwordError(msg,msg==='invalid_password'?'newPassword':'currentPassword');
    }
  } finally {
    pending='';
    el('save').disabled=el('dismiss').disabled=false;
  }
  authenticated=false;
  data=updated=null;
  passwordDialog.close();
  render();
  el('password').focus();
};
function refresh(){if(!document.hidden&&!modal.open&&!passwordDialog.open&&authenticated)request('status');}
document.addEventListener('visibilitychange',refresh);
window.addEventListener('online',refresh);
window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
request('status');
