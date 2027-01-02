'use strict';
function trackTitle(g){
 return (typeof g?.trackName==='string'&&g.trackName.trim())||
        (typeof g?.name==='string'&&g.name.split('·')[0].trim())||'';
}
function tyreHeat(t,lo,hi,state){
 if(!Number.isFinite(t))return ['#87919c','Нет данных','—'];
 if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo>=hi)return ['#87919c','Нет профиля','—'];
 const status=state||(t<lo?'cold':t>hi?'hot':'ok');
 return status==='cold'?['#59caff','Холодная','↓']:status==='hot'?['#ff655f','Перегрев','↑']:['#baff46','Прогрета','✓'];
}
function createRaceUI(demo=false,onStale=()=>{},audioHidden=()=>document.hidden){
 const host=document.createElement('div'),root=host.attachShadow({mode:'open'});
 document.body.append(host);
 host.hidden=!demo;
 root.innerHTML=`
<style>
:host{all:initial;position:fixed;top:0;right:0;bottom:0;left:0;z-index:9999;background:#080b0e;color:#f6f9fb;--green:#bdff43;--red:#ff675e;--blue:#65d6ff;--mut:#a3afb9;font-family:Arial,sans-serif;font-variant-numeric:tabular-nums;user-select:none;color-scheme:dark}
:host([hidden]),[hidden]{display:none!important}
*{box-sizing:border-box}
main{position:absolute;inset:max(.7dvh,env(safe-area-inset-top)) max(2vw,env(safe-area-inset-right)) max(1.4dvh,env(safe-area-inset-bottom)) max(2vw,env(safe-area-inset-left));display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:14% 58% 24%;gap:2%;font-size:min(1.57vw,3.33dvh)}
header,.row,.center,button,.between,footer,.title,.chip{display:flex;align-items:center;gap:.6em}
.between{justify-content:space-between}.center,button{justify-content:center}header{min-width:0;border-bottom:1px solid #354047;gap:1em}
.logo{font-size:1.27em;font-weight:700;letter-spacing:-.055em;font-style:italic;white-space:nowrap}
em,.plus{color:var(--green)}.space{flex:1}
svg{display:block}.logo img{width:1.95em;height:1.95em;border-radius:22%}.title{min-width:0;padding-left:1em;border-left:1px solid #344047;flex:1}
#name{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:1.14em}
button,a{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
button{background:#1a2026;border:1px solid #303940;border-radius:.6em;min-width:3em;min-height:2.9em;padding:0 .75em;font-weight:700}
header button{flex:none;background:transparent;border:0;min-width:max(3em,44px);padding:0;height:100%}
button:active{background:#364047}button svg{width:1.65em;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.chip{color:#ffd285;background:#302719;padding:.45em .75em;border-radius:.5em;font-size:.83em;font-weight:800;letter-spacing:.07em}
.chip:before{content:'';width:.6em;height:.6em;background:currentColor;border-radius:50%}
small{color:var(--mut);font-size:.83em;letter-spacing:.08em;font-weight:700;text-transform:uppercase}
section{display:grid;grid-template-columns:28fr 42fr 28fr;gap:1.1%;min-height:0}
article,footer{background:linear-gradient(135deg,#171d22,#0e1217);border:1px solid #2a333c;border-radius:1em;min-height:0;min-width:0;overflow:hidden}
article{display:flex;flex-direction:column;justify-content:space-between;padding:1.02em 1.15em}
#delta{font-size:3.53em;letter-spacing:-.055em;font-weight:800;line-height:1.05}
#graph{width:100%;height:25%;min-height:0} .times{border-top:1px solid #323b42;padding-top:.5em;display:grid;gap:.32em}
.times b{font-size:1.18em}.times small{font-size:.78em}.core{background:radial-gradient(ellipse at 50% 37%,#233031,#10151a 76%)}
#rev{font-size:1.2em}#rpmbar{display:flex;gap:.24em;height:6%;transform:skew(-12deg)}#rpmbar i{flex:1;background:#343e46;border-radius:.12em}
.speed{display:flex;align-items:center;justify-content:space-evenly;height:49%;line-height:.9}
#km{font-size:6.4em;font-weight:700;letter-spacing:-.035em;font-style:italic;padding-right:.1em}
#gear{display:grid;place-items:center;border-radius:.18em;color:var(--green);background:#202f1c;border:1px solid #739443;font-size:4.2em;width:1.18em;height:1.22em;font-weight:900}
.meter{display:grid;grid-template-columns:4.9em 1fr 3.35em;align-items:center;gap:.5em}.meter b{text-align:right}
.bar{height:.78em;border-radius:.24em;background:#2e373e;overflow:hidden}.bar i{display:block;height:100%;background:var(--green)}
#stop{background:var(--red)}.car{display:grid;grid-template-columns:1fr 42% 1fr;grid-template-rows:1fr 1fr;place-items:center;height:68%;min-height:0}
.car svg{width:100%;height:100%;grid-column:2;grid-row:1/3}
.car b{font-size:1.57em;letter-spacing:-.05em}.car b:nth-of-type(even){justify-self:end}.car b:nth-of-type(odd){justify-self:start}
#fuelPanel{display:grid;grid-template-columns:auto 1fr;gap:.18em .4em;align-items:center;
 min-height:44px;flex:none;background:transparent;border:none;border-top:1px solid #323b42;
 border-radius:0;padding:.38em 0 0;text-align:left;line-height:1.12}
#fuelPanel:active{background:#202931}
#fuelPanel b{font-size:1.14em;white-space:nowrap;text-align:right}
#fuelPanel .bar{grid-column:1/-1;height:.42em;margin-top:.15em}
#strategyAction{grid-column:1/-1;color:#bdff43;text-align:center;white-space:nowrap;font-size:.8em}
#fuelbar{background:var(--blue)}#range{color:var(--blue)}
#fuelDetail{overflow:auto;overscroll-behavior:contain}
#fuelDetail button{min-height:44px}
#fuelDetail p{white-space:pre-line}
footer{padding:0 1.3em;gap:1.3em;position:relative;background:linear-gradient(105deg,#22301c,#121a19 42%,#10161b);border-color:#364832}
#arrow{height:70%;aspect-ratio:1;color:var(--green);background:#b5ff4213;border-radius:20%;display:grid;place-items:center}#arrow svg{width:76%}
#cue{font-size:2.07em;letter-spacing:-.038em;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#zone{color:var(--green)}.target{border-left:1px solid #37433c;padding-left:1.4em;flex-shrink:0}.target b{font-size:1.9em;letter-spacing:-.04em}
#prompt{min-width:0;flex:1}#progress{height:3px;position:absolute;bottom:0;left:0;background:var(--green)}
dialog{border:1px solid #3a464b;border-radius:1.2em;color:white;background:#151b20;width:min(92vw,34em);padding:1.3em;font-size:clamp(13px,3.4dvh,19px);max-height:94dvh}
dialog::backdrop{background:#030509de}dialog h2{margin:0;font-size:1.35em}dialog p{line-height:1.4;color:#c2cdd6}dialog .row{flex-wrap:wrap;margin:.65em 0}dialog a{color:var(--green)}input{width:100%;accent-color:var(--green)}.chosen{background:var(--green);color:#101605}#rotate{display:none}
@media(min-aspect-ratio:23/10){main{font-size:3.5dvh}article{padding:.65em 1.3em}}
@media(max-aspect-ratio:17/10){main{font-size:1.53vw}#km{font-size:6em}}
@media(orientation:portrait){
main{inset:max(1dvh,env(safe-area-inset-top)) max(3vw,env(safe-area-inset-right)) max(1.4dvh,env(safe-area-inset-bottom)) max(3vw,env(safe-area-inset-left));grid-template-columns:1fr 1fr;grid-template-rows:11fr 33fr 20fr 32fr;gap:1.2% 2.2%;font-size:min(3.5vw,1.78dvh)}
section{display:contents}
header{grid-area:1/1/2/3;display:grid;grid-template-columns:minmax(0,1fr) auto auto auto auto;grid-template-rows:56% 44%;column-gap:.05em;row-gap:0;border:none}
.logo{grid-column:1;gap:.35em;font-size:1.3em}.logo img{height:auto;width:1.85em}
.chip{grid-column:2;font-size:.76em;padding:.45em .66em;margin-right:.4em}
.title{grid-area:2/1/3/4;border:0;padding-left:.12em}#name{font-size:1.12em;letter-spacing:-.025em}
header>.row:not(.logo){grid-area:2/4/3/6;justify-self:end;font-size:.94em}
header button{min-width:44px;min-height:44px;padding:0}#toggle{grid-area:1/3}#full,#raceVoice{grid-area:1/4}#menu{grid-area:1/5}#menu svg{width:1.9em}
article{padding:1em .92em}.core{grid-area:2/1/3/3;padding:1em 1.25em}
#km{font-size:7.4em}#gear{font-size:4.55em;font-weight:700}.speed{height:51%;gap:1.45em;justify-content:center}#rev{font-size:1.23em}
.meter{grid-template-columns:5em 1fr 3.3em}.meter b{font-size:1.06em}
article:first-child{grid-area:4/1}article:last-child{grid-area:4/2}
#delta{font-size:2.95em;font-weight:700}#result{letter-spacing:.02em;font-size:.68em}article:not(.core) small{font-size:.71em;letter-spacing:.04em}
.times b{font-size:1em}.times{gap:.48em}#graph{height:29%}
.car{grid-template-columns:1fr 46% 1fr;height:62%}.car b{font-size:1.28em}
footer{grid-area:3/1/4/3;display:grid;grid-template-columns:21% 34% 1fr;grid-template-rows:54% 46%;padding:.6em 1.12em .8em;gap:0}
#arrow{height:auto;width:82%;max-height:100%}#prompt{grid-area:1/2/2/4}#cue{font-size:min(1.8em,var(--size,1.8em))!important}#zone{font-size:.76em}.target{padding-left:1.1em;align-self:center}
.target:nth-of-type(3){grid-area:2/1/3/3;padding-left:0;border:0}
.target b{font-size:1.68em}.target small{font-size:.72em}
dialog{font-size:min(3.9vw,2.2dvh);padding:1em;max-width:94vw}
dialog h2{font-size:1.1em}
#rotate{display:none}
}
@media(orientation:portrait) and (min-aspect-ratio: 3/5){#km{font-size:6.7em}#arrow{width:3.5em}main{font-size:min(3.3vw,1.68dvh)}}
#wheels b{font-size:1.21em;white-space:nowrap;text-align:center}#wheels b::after{content:attr(data-state);display:block;font-size:.57em;letter-spacing:-.02em;margin-top:.2em}
@media(orientation:portrait){#wheels b{font-size:1.04em;letter-spacing:-.05em}.car{grid-template-columns:29% 42% 29%}}
#detail input{background:#090e13;color:#fff;border:1px solid #51606c;font:inherit;border-radius:.45em;padding:.5em;width:5em}
#detail label{display:flex;align-items:center;gap:.5em}#detail small{letter-spacing:0}
#detail .row{justify-content:space-between}#detail p{margin:.7em 0;font-size:.88em}
.chip{white-space:nowrap;letter-spacing:.02em}
#link{max-width:10em;overflow:hidden}
#arrow svg{height:76%}
#arrow{min-width:0}
#arrow.idle{background:transparent}
#detail{overflow:auto;overscroll-behavior:contain;width:min(96vw,510px);max-width:96vw;
 max-height:calc(100dvh - max(16px,env(safe-area-inset-top)) - max(16px,env(safe-area-inset-bottom)));
 font-size:clamp(14px,3.9vw,17px);padding:0 .86em 1em;scroll-padding-top:64px}
#detail>.between{position:sticky;top:0;z-index:1;background:#151b20;padding:.55em 0;border-bottom:1px solid #344047}
#detail input,#detail select{font-size:max(16px,1em);min-height:44px}
#detail select{background:#1b242d;color:white;border:1px solid #415263;border-radius:8px;width:100%;padding:.35em}
#detail button,#detail summary,#detail label{min-height:44px}
#detail summary{cursor:pointer;padding:.75em 0}
#detail input[type=checkbox]{width:22px;accent-color:var(--green)}
#detail .check{flex-wrap:nowrap}
#wheelGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.48em}
#wheelGrid>div{background:#0b1015;border-radius:.8em;padding:.64em;display:flex;flex-direction:column;
 font-size:.88em;line-height:1.4;overflow-wrap:anywhere;color:#c5d0db}
#wheelGrid small{font-size:.9em;line-height:1.3;text-transform:none}
#wheelGrid b{font-size:1.85em;line-height:1.15;margin-top:.15em}
#wheelGrid .thermal{font-weight:700;margin-bottom:.36em}
#wheelGrid .risk{color:#ffcc7c;font-weight:700}
#axles,#gripInfo,#gripStats42{white-space:pre-line}
#gripStrip42{grid-column:1/-1;grid-row:3;white-space:nowrap;font-size:clamp(10px,.82em,16px);font-weight:700;line-height:1.32;color:var(--blue)}
#gripStrip42[data-replace=yes],#gripAction42{color:#ffd285}
#gripPanel42{padding:.7em;background:#10171e;border-radius:.7em;border:1px solid #32454f}
#gripPanel42 .between{margin-top:.45em;gap:.4em}
#gripPanel42 b{font-size:1.3em;color:var(--blue)}
#gripPanel42 span{font-size:.86em}
#gripPanel42 p{margin:.5em 0 0}
#detail h3{margin:.8em 0 .4em;font-size:1.04em}
#limits select{flex-basis:100%}
#notice{color:#ffcd86}
#detail label{flex-wrap:wrap}
#cue{white-space:normal;overflow-wrap:anywhere;line-height:1.09}
@media(orientation:portrait){
 .title{overflow:hidden}
 header>.row:not(.logo){white-space:nowrap}
 .target{min-width:0}
 #entry{font-size:1.65em}
 #entry.time{font-size:1.24em}
 #fuelPanel b{font-size:1.14em;letter-spacing:-.02em}
 .times{gap:.76em}
 .times b{font-size:1.08em}
 #cue{font-weight:700}
 #wheels b::after{font-size:.64em}
 .car{grid-template-columns:27% 46% 27%}
 .chip{font-size:.73em}
 #link{padding:.4em .5em}
 #mark,#target{letter-spacing:.02em}
}
@media(orientation:landscape){
 #arrow{flex:none}
 #cue{font-size:min(1.8em,var(--size,1.8em))!important}
 .target{padding-left:.65em}
 footer{gap:.75em;padding:0 .85em}
}
header #quickCoach{flex:none;min-height:44px;padding:0 .8em;background:var(--green);color:#111809;font-weight:800;white-space:nowrap;border-radius:.8em}
@media(orientation:portrait){
 main{grid-template-rows:minmax(90px,11fr) 33fr 20fr 32fr}
 header{grid-template-rows:1fr 44px}
}
header #quickCoach[aria-pressed=true]{background:#21381d;color:var(--green);border:1px solid #679942}
#quickCoach:not([hidden])+#name{font-size:1em;color:#c6d3de}
#restoreSound{color:#ffcf87;font-size:.91em;font-weight:bold}#restoreSound:not([hidden])+#name{display:none}
#raceVoice{color:#ffd285}
#raceVoice[aria-pressed=true]{color:var(--green)}
.names{min-width:0;line-height:1.05}.names b,#vehicle{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}#vehicle{color:#b6c8da;font-size:.83em}#vehicle:empty,#restoreSound:not([hidden])+.names{display:none}
#tools button{width:100%;margin:.5em 0}
/* Keep distance separate from fuel range in both layouts. */
main header>.row#lapGroup{display:grid;grid-template-columns:auto auto;gap:2px 4px;align-items:center;line-height:1.08;white-space:nowrap;justify-items:center}
#lapGroup #place31:empty{display:none}
#lapGroup #place31:not([hidden]):not(:empty)~small{display:none}
#lapGroup #lap{grid-column:2;grid-row:1}
#lapGroup #finishLine{grid-column:1/-1;grid-row:2;display:flex;align-items:center;gap:4px;color:var(--green);font-size:11px;letter-spacing:0}
#finishLine svg{width:12px;height:12px;fill:currentColor}
#finishLine span{color:var(--mut)}
#finishLine[data-time=yes] span,#finishLine[data-time=no] svg{display:none}
@media(max-width:430px){#lapGroup #finishLine{font-size:10px}}
</style>
<main>
<header><div class="row logo"><img src="/icon-192.png?v=1.44.0" width="38" height="38" alt=""><div>APEX <em>RADIO</em></div></div>
<div class="title"><button id="quickCoach" hidden aria-pressed="false" aria-label="Включить тренера">▶ Тренер</button><button id="restoreSound" hidden>Вернуть звук</button><div class="names"><b id="name"></b><div id="vehicle"></div></div></div><span class="chip" id="link"></span><div class="row" id="lapGroup"><b hidden id="place31"></b><small>Круг</small><b id="lap" style="font-size:1.3em"></b>
<div id="finishLine" data-time="no" title="До финиша"><svg viewBox="0 0 16 16" aria-label="До финиша"><path d="M1 1h1v14H1zM3 1h3v3H3zm6 0h3v3H9zM6 4h3v3H6zm6 0h3v3h-3zM3 7h3v3H3zm6 0h3v3H9z"/></svg><span>До финиша</span><b id="lapsToFinish">—</b></div></div>
<button id="toggle" aria-label="Пауза"></button>
<button id="raceVoice" hidden aria-label="Включить голос" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="M3 9H7L13 4V20L7 15H3Z"/><path id="waves" d="M17 9L23 15M23 9L17 15"/></svg></button>
<button id="full" aria-label="Полный экран"><svg viewBox="0 0 24 24"><path d="M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15"/></svg></button>
<button id="menu" aria-label="Меню"><svg viewBox="0 0 24 24"><path d="M3 6H21M3 12H21M3 18H21"/></svg></button><button id="ask31" hidden aria-label="Спросить инженера">?</button></header>
<section>
<article><div class="between"><small>К эталону · с</small><small id="result"></small></div>
<div id="delta"></div>
<svg id="graph" viewBox="0 0 240 54" preserveAspectRatio="none"><defs><linearGradient id="shade" x2="0" y2="1"><stop id="ink" stop-opacity=".35"/><stop offset="1" stop-opacity="0"/></linearGradient><pattern id="grid" width="30" height="17" patternUnits="userSpaceOnUse"><path d="M30 0H0V17" fill="none" stroke="#35404b" stroke-width="1"/></pattern></defs><rect width="240" height="54" fill="url(#grid)"/><path id="area" fill="url(#shade)"/><path id="curve" stroke-width="2.4" fill="none"/><circle id="head" r="3.6"/></svg>
<div class="times"><div class="between"><small>Текущий ≈</small><b id="now"></b></div><div class="between"><small>Прошлый</small><b id="last"></b></div><div class="between"><small id="refLabel">Эталон</small><b class="plus" id="ref"></b></div></div>
</article>
<article class="core"><div class="between"><div><b id="rev"></b> <small>об/мин</small></div><small id="pace"></small><small>км/ч</small></div><div id="rpmbar"></div>
<div class="speed"><div id="gear"></div><div id="km"></div><small hidden id="speedUnit31">км/ч</small></div>
<div class="meter"><small>Газ</small><div class="bar"><i id="go"></i></div><b id="gas"></b></div>
<div class="meter"><small>Тормоз</small><div class="bar"><i id="stop"></i></div><b id="brake"></b></div></article>
<article><div class="between"><small>Шины · <span id="rubber">°C</span></small><small style="color:var(--blue)" id="temp"></small></div>
<div class="car" id="wheels" role="button" aria-label="Данные четырёх колёс" tabindex="0" style="cursor:pointer"><b id="w0"></b><b id="w1"></b><b id="w2"></b><b id="w3"></b>
<svg viewBox="0 0 100 160"><defs><linearGradient id="metal"><stop stop-color="#37434b"/><stop offset=".16" stop-color="#a8b6bd"/><stop offset=".35" stop-color="#45515d"/><stop offset=".53" stop-color="#697885"/><stop offset=".84" stop-color="#93a1ab"/><stop offset="1" stop-color="#29343f"/></linearGradient></defs>
<path d="M28 8Q50 1 72 8L79 24 77 59 74 69 77 124 72 149Q50 156 28 149L23 124 26 69 23 59 21 24Z" fill="url(#metal)" stroke="#929ca3"/>
<path d="M46 7H54V150H46Z" fill="#baff46"/><path d="M26 15L43 19 32 22M74 15L57 19 68 22" fill="#defaff"/>
<path d="M27 47Q50 36 73 47L65 67Q50 61 35 67ZM27 56L33 74 32 101 27 109ZM73 56L67 74 68 101 73 109ZM33 107Q50 114 67 107L72 126Q50 135 28 126Z" fill="#10181f" stroke="#314253"/>
<path d="M25 135H40M60 135H75" stroke="#ff715f" stroke-width="4"/><path d="M18 144H82V151H18Z" stroke="#819098" fill="#20272c"/>
<g fill="#65d6ff"><rect id="t0" x="9" y="24" width="10" height="29" rx="3"/><rect id="t1" x="81" y="24" width="10" height="29" rx="3"/><rect id="t2" x="9" y="105" width="10" height="29" rx="3"/><rect id="t3" x="81" y="105" width="10" height="29" rx="3"/></g></svg>
<span id="gripStrip42" hidden></span></div>
<button id="fuelPanel" aria-label="Топливо и прогноз" aria-haspopup="dialog">
<small>Топливо</small><b id="fuel"></b><small>Запас</small><b id="range"></b>
<small>Финиш</small><b id="balance"></b><span id="fuelTrack" class="bar"><i id="fuelbar"></i></span><small id="strategyAction" hidden></small><small hidden id="cost31"></small></button></article>
</section>
<footer><div id="arrow"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round"><path id="dir"/></svg></div>
<div id="prompt"><small id="zone"></small><div id="cue"></div></div>
<div class="target"><small id="mark"></small><div><b id="distance"></b> <small id="unit"></small></div></div>
<div class="target"><small id="target"></small><div><b id="entry"></b> <small id="units"></small></div></div><div id="progress"></div><div id="note31" hidden></div></footer>
<div id="wait31" hidden><small id="waitSource31"></small><strong id="waitTitle31"></strong><span id="waitInfo31"></span><button id="waitAction31"></button></div>
<dialog id="more31"><p id="moreText31"></p><form method="dialog"><button>Закрыть</button></form></dialog>
</main>
<dialog id="toolsDialog"><div class="between"><h2>Apex Radio · Экран гонки</h2><button id="close">Закрыть</button></div><div id="tools"></div>
<p>Минус — выигрыш к эталону. График показывает последние 12 секунд, выше — быстрее. Температуры показаны по колёсам, Δ — разница между самым горячим и холодным.</p>
<p>Под машиной показано расчётное сцепление передней и задней оси. Нажмите на машину, чтобы увидеть прогноз.</p>
<p>Голубое число сверху — разница скоростей в одной точке трассы, км/ч. Вход — скорость в точке поворота на эталонном круге. Расстояние по эталону приблизительное. Полоска оборотов показывает долю от наблюдаемого максимума за сессию.</p></dialog>
<dialog id="detail" aria-labelledby="tyreTitle"><div class="between"><h2 id="tyreTitle">Шины</h2><small>↑ По ходу</small><button id="back">Закрыть</button></div>
<p id="wheelInfo"></p>
<div id="gripPanel42">
<strong>Сцепление осей · оценка</strong>
<div class="between"><span>Передняя ось<br><b id="gripFront42"></b></span><span>Задняя ось<br><b id="gripRear42"></b></span></div>
<p id="gripStats42"></p><p id="gripAction42"></p>
<p>100% — исходное сцепление комплекта. Это оценка по телеметрии, а не процент износа шин.</p>
</div>
<p id="axleProfiles"></p><div id="wheelGrid"></div>
<p id="axles"></p><p id="slipInfo"></p><p id="wearInfo"></p>
<h3>Торможение и темп</h3><p id="gripInfo"></p>
<div id="stint"></div>
<h3>Температура и голос</h3>
<label class="check"><input type="checkbox" id="heatVoice">Сообщать голосом о перегреве</label>
<label class="check"><input type="checkbox" id="showSlip">Показывать проскальзывание</label>
<p>Задайте рабочий диапазон в °C. Настройка для состава на выбранной оси важнее общей. Это ваши ориентиры, а не пороги GT7.</p>
<form id="limits" class="row"><select id="axis" aria-label="Диапазон прогрева"><option value="all">Общий диапазон</option>
<option id="frontChoice" value="front" disabled>Передняя ось</option><option id="rearChoice" value="rear" disabled>Задняя ось</option></select>
<label>От <input required type="number" min="0" max="200" step="0.1" id="low"></label><label>До <input required type="number" min="0" max="200" step="0.1" id="high"></label><button>Сохранить</button></form>
<p id="notice" role="status"></p>
<p>Скорость колеса и Δ к скорости машины рассчитаны по данным GT7. Изменение температуры за 10 секунд появляется после непрерывного замера. Проскальзывание оценивается на прямой при движении вперёд быстрее 30 км/ч.</p></dialog>
<dialog id="fuelDetail" aria-labelledby="fuelHeading">
<div class="between"><h2 id="fuelHeading">Топливо и прогноз</h2><button id="fuelBack">Закрыть</button></div>
<p id="fuelInfo"></p><p id="fuelPlan"></p>
<p>Баланс на финише учитывает резерв. Минус показывает, сколько не хватает до финиша, плюс — остаток сверх резерва. Проценты считаются от полного бака.</p>
</dialog>`;
 const ids=Object.fromEntries([...root.querySelectorAll('[id]')].map(el=>[el.id,el])),q=k=>ids[k],num=Number.isFinite;
 function writeText(el,value){
   if(globalThis.HomecatLocale)HomecatLocale.write(el,value);
   else if(el.textContent!==String(value))el.textContent=value;
 }
 const put=(k,v)=>writeText(q(k),v);
 const fmt=n=>num(n)&&n>0?Math.floor(n/60000)+':'+(n%60000/1000).toFixed(3).padStart(6,'0'):'—';
 const heat=typeof createHeat==='function'&&!demo?createHeat():null;
 const defaults=[70,95],profiles=new Map();
 const validBounds=b=>Array.isArray(b)&&num(b[0])&&num(b[1])&&b[0]>=0&&b[0]<b[1]&&b[1]<=200;
 const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}};
 function store(key,value){
   try{localStorage.setItem(key,JSON.stringify(value));put('notice','Сохранено на этом устройстве')}
   catch{put('notice','Применено до закрытия страницы')}
 }
 function bounds(k){
   if(!profiles.has(k)){
     const saved=read(k,null);
     profiles.set(k,validBounds(saved)?saved:null);
   }
   return profiles.get(k);
 }
 const common='hc80.tyre.v1';
 const keys={all:common};
 let ranges=[],thermal=null;
 const selected=()=>keys[q('axis').value]||common;
 function showLimits(){
   const [lo,hi]=bounds(selected())||bounds(common)||defaults;
   q('low').value=lo;q('high').value=hi;
   put('notice','');
 }
 q('axis').onchange=showLimits;
 q('heatVoice').checked=!!heat&&read('hc80.heatVoice.v1',false)===true;
 q('heatVoice').disabled=!heat;
 q('showSlip').checked=read('hc80.showSlip.v1',true)!==false;
 q('heatVoice').onchange=()=>store('hc80.heatVoice.v1',q('heatVoice').checked);
 q('showSlip').onchange=()=>{store('hc80.showSlip.v1',q('showSlip').checked);refresh()};
 showLimits();
 function readHeat(m,age,notify){
   const s=m.stint;
   const shared=bounds(common)||(!s?defaults:null);
   for(const side of ['front','rear']){
     const compound=s?.[side];
     const known=compound&&compound!=='unknown';
     const key=known?common+'.'+side+'.'+compound:null;
     if(keys[side]!==key){
       keys[side]=key;
       q(side+'Choice').disabled=!known;
       put(side+'Choice',(side==='front'?'Передняя ось':'Задняя ось')+' · '+(known?compound:'укажите состав'));
       if(q('axis').value===side){
         q('axis').value='all';
         showLimits();
       }
     }
     const i=side==='front'?0:2;
     ranges[i]=ranges[i+1]=(key&&bounds(key))||shared;
   }
   thermal=heat?.frame(m,ranges,age,notify&&q('heatVoice').checked&&!audioHidden()&&!!(s||bounds(common)));
   if(notify&&thermal?.alerts.length)view.onHeat?.(thermal.alerts,m.f);
 }
 q('limits').onsubmit=e=>{
   e.preventDefault();
   const values=[Number(q('low').value),Number(q('high').value)];
   if(!validBounds(values))return put('notice','Укажи границы от 0 до 200, нижняя меньше верхней');
   profiles.set(selected(),values);
   store(selected(),values);
   readHeat(latestFrame,performance.now()-received,false);refresh();
 };
 const cells=['Переднее левое','Переднее правое','Заднее левое','Заднее правое'].map(label=>{
   const el=document.createElement('div');
   for(const tag of ['small','b','div','div','div','div','div','div','div'])el.appendChild(document.createElement(tag));
   el.children[0].textContent=label;
   el.children[4].hidden=true;
   el.children[5].className='thermal';
   el.children[8].className='risk';
   for(const i of [5,6,7,8])el.children[i].style.order=-1;
   el.children[0].style.order=el.children[1].style.order=-2;
   q('wheelGrid').appendChild(el);
   return el;
 });
 const signed=(v,unit)=>num(v)?(v>0?'+':v<0?'−':'')+Number(Math.abs(v).toFixed(1))+unit:'—';
 const finalLap=f=>f?.total>0&&f.lap>=f.total;
 function paintCondition(m,fresh){
   const s=m.stint,f=m.f;
   const live=fresh&&m.source==='live'&&!!f?.sid&&s?.sid===f.sid&&!s.confirm&&
     !m.grip?.confirm&&!m.pitStop?.active&&!f.pitActive;
   const c=live?s.condition:null;
   const pct=n=>num(n)&&n>=0&&n<=100?Math.round(n)+'%':'—';
   const front=pct(c?.front),rear=pct(c?.rear),measured=front!=='—'||rear!=='—';
   put('gripFront42',front);put('gripRear42',rear);
   const reliable=measured&&c.confidence==='high',replace=reliable&&c.replace===true&&!finalLap(f);
   const strip=q('gripStrip42');
   if(strip.hidden!==!measured)strip.hidden=!measured;
   const flag=replace?'yes':'no';
   if(strip.dataset.replace!==flag)strip.dataset.replace=flag;
   put('gripStrip42',measured?'Сцепл. ≈ '+front+' / '+rear:'');
   const lines=[];
   if(!fresh)lines.push('Нет свежих данных');
   else if(s?.confirm||m.grip?.confirm)lines.push('Подтвердите обслуживание');
   else if(f?.pitActive||m.pitStop?.active)lines.push('В боксах');
   else if(!measured)lines.push('Недостаточно данных');
   if(c){
     const quality=c.confidence==='high'?'Высокая достоверность':
       c.confidence==='medium'?'Средняя достоверность':'Низкая достоверность';
     if(measured)lines.push(quality);
     if(Number.isInteger(c.laps)&&Number.isInteger(c.zones))
       lines.push('Сопоставимых кругов · '+c.laps+' / зон · '+c.zones);
     const loss=c.paceLossMs;
     lines.push('Потеря темпа за круг · '+(num(loss)&&loss>=0?(loss/1000).toFixed(3)+' с':'—'));
     const left=c.remaining;
     lines.push('До снижения сцепления на 10% · '+(reliable&&num(left)&&left>=0?'≈ '+Number(left.toFixed(1))+' кр.':'—'));
   }
   put('gripStats42',lines.join('\n'));
   put('gripAction42',replace?'Планируйте замену шин':'');
   if(q('gripAction42').hidden!==!replace)q('gripAction42').hidden=!replace;
   return replace;
 }
 function paint(temps,fresh,m,classic){
   const replace=paintCondition(m,fresh);
   const g=m.grip;
   const grip=fresh&&m.source==='live'&&g&&g.state!=='stale'&&!(g.age_ms>180)&&
     ['sid','lap','seq'].every(k=>g[k]==null||g[k]===m.f[k])?g:null;
   const showSlip=q('showSlip').checked;
   const diff=(a,b)=>num(a)&&num(b)?signed(a-b,'°'):'—';
   const mean=(a,b)=>num(a)&&num(b)?(a+b)/2:null;
   const [fl,fr,rl,rr]=temps;
   const axle=(key,i)=>{
     const compound=m.stint?.[key];
     const name=({unknown:'—',snow:'Снег',dirt:'Грязь',road:'Дорожные',sport:'Спорт'})[compound]||compound||'—';
     return name+(ranges[i]?' ('+ranges[i].join('–')+'°)':'');
   };
   put('axleProfiles',fresh&&m.stint?'Перед · '+axle('front',0)+' / Зад · '+axle('rear',2)+' · вручную':'');
   put('axles','Лево − право · перед '+diff(fl,fr)+' · зад '+diff(rl,rr)+'\nПеред − зад · среднее '+diff(mean(fl,fr),mean(rl,rr)));
   const reason=({turn:'Поворот',speed:'Низкая скорость',direction:'Смена направления',pit:'Пит-лейн',quality:'Недостаточно надёжных данных',missing:'Нет данных',straight:'Прямая'})[grip?.slipReason];
   put('slipInfo',showSlip?'Проскальзывание · экспериментальная оценка · '+(reason||'нет свежих данных'):'');
   const trend=({pit:'В боксах',service:'Подтвердите обслуживание',quality:'Круги несопоставимы',
       pace:'Темп снизился'})[grip?.reason]||
     ({stable:'Стабильно',declining:'Снижение эффективности'})[grip?.trend]||'Недостаточно данных';
   const summary=[trend+' · сопоставимых кругов '+(grip?.observations??'—')];
   if(num(grip?.brake_pct))summary.push('Тормозной путь '+signed(grip.brake_pct,'%'));
   if(num(grip?.pace_pct))summary.push('Время круга '+signed(grip.pace_pct,'%'));
   if(!replace&&grip?.replace&&!finalLap(m.f))summary.push('Планируйте замену шин');
   else if(!replace&&num(grip?.recheck))summary.push('Повторная проверка через '+grip.recheck+' кр.');
   put('gripInfo',summary.join('\n'));
   for(let i=0;i<4;i++){
     const t=temps[i], [lo,hi]=ranges[i]||[];
     const wheel=fresh?thermal?.wheels[i]:null;
     const state=wheel?.state;
     const [color,label,arrow]=tyreHeat(t,lo,hi,state);
     const boundary=Math.abs(t-lo)<1||Math.abs(t-hi)<1;
     const exact=num(t)?t.toFixed(1):'';
     const rounded=Number(exact);
     const shown=t<lo&&rounded>=lo?'<'+lo:t>hi&&rounded<=hi?'>'+hi:exact;
     if(classic){
       put('w'+i,num(t)?(boundary?shown:Math.round(t))+'°':'—');
       q('w'+i).dataset.state=num(t)?label:'—';q('w'+i).style.color=color;
       q('t'+i).setAttribute('fill',color);
     }
     const parts=cells[i].children;
     parts[1].style.color=parts[5].style.color=color;
     const write=(j,text)=>writeText(parts[j],text);
     write(1,num(t)?shown+' °C':'—');
     write(5,arrow+' '+label+(state==='hot'&&num(wheel.seconds)?' · '+Math.floor(wheel.seconds)+' с':''));
     write(6,'За 10 с · '+signed(wheel?.delta,'°'));
     const slip=grip?.slipReason==='straight'&&m.f.speed>30&&!m.pitStop?.active?grip.slip?.[i]:null;
     write(7,showSlip?'Скольжение · '+signed(slip,'%'):'');
     const warning=({spin:'Возможна пробуксовка',lock:'Возможна блокировка'})[grip?.flags?.[i]];
     write(8,showSlip&&num(slip)&&warning?warning:'');
   }
 }
 q('wheels').onclick=()=>q('detail').showModal();q('wheels').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();q('wheels').click()}};
 q('back').onclick=()=>q('detail').close();
 q('fuelPanel').onclick=()=>{q('fuelDetail').showModal();refresh()};
 q('fuelBack').onclick=()=>q('fuelDetail').close();
 const modal=q('toolsDialog'),bars=Array.from({length:28},()=>q('rpmbar').appendChild(document.createElement('i')));
 q('close').onclick=()=>modal.close();q('menu').onclick=()=>modal.showModal();
 q('full').hidden=!document.fullscreenEnabled;
 q('full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{q('full').hidden=true}};
 let history=[],key,session,max=0,spoken,received=0,expiry=0,scheduled;
 let frameId=0,visual,shift,context,model,raf=0,revealTimer,dashboard;
 let latestFrame={state:'waiting'},trainer,guide,expired=false;
 function project(now){
   const m=latestFrame,age=demo?0:Math.max(0,now-received);
   const active=visual&&visual.start<=now&&now<visual.end?visual:null;
   model=deriveRaceModel(m,trainer,guide,age,{demo,active,frameId,hidden:!demo&&document.hidden,
     coachOn:!!trainer&&q('quickCoach').ariaPressed!=='false'});
   if(!model.locked||visual&&now>=visual.end)visual=null;
   context=stepContext(context,model,now);
 }
 function draw(){
   raf=0;
   if(host.hidden||window.mobileInBackground)return;
   const now=performance.now();
   if(!model||model.fresh&&now-received>180&&!demo||model.ok&&now-received>=750&&!demo||
      context.expiresAt&&now>=context.expiresAt)project(now);
   render(latestFrame,trainer,guide);
 }
 function refresh(){
   if(host.hidden||window.mobileInBackground)return;
   project(performance.now());
   if(!dashboard?.enabled())draw();
   else if(!raf)raf=requestAnimationFrame(draw);
 }
 function observeCue(m,coach,profile){
   const f=m.f;
   if(!f||!coach?.locked||coach.reversed||f.finished||f.pitActive||m.pitStop?.active||
      latestFrame.source!==m.source||session!==f.sid||key!==f.lid||guide!==profile||trainer!==coach||latestFrame.direction!==m.direction||latestFrame.trackId!==m.trackId){
     visual=null;clearTimeout(revealTimer);
   }
   const held=visual?.action.key;
   if((held==='lift'&&f.brake>=10)||(held==='full'&&f.brake>=10)||
      (['gas','quick'].includes(held)&&f.brake>=60)){
     visual=null;clearTimeout(revealTimer);
   }
   const a=m.visualCue;
   if(!a||!coach?.locked||!num(a.wait)||a.wait<0)return;
   const start=performance.now()+a.wait*1000;
   const pending=visual={action:a,start,end:start+(a.key==='lift'?900:a.priority===4?1050:2400)};
   clearTimeout(revealTimer);
   function reveal(){
     if(pending!==visual)return;
     const left=start-performance.now();
     if(left>0)revealTimer=setTimeout(reveal,Math.ceil(left));
     else refresh();
   }
   if(a.wait)revealTimer=setTimeout(reveal,Math.ceil(a.wait*1000));
 }
 function cancelVisual(action){
   if(visual?.action!==action)return;
   visual=null;
   clearTimeout(revealTimer);
   refresh();
 }
 function clear(){
   if(!spoken)return;
   spoken=null;
   if(!demo)clearTimeout(scheduled);
   if(!dashboard?.enabled())put('cue','');
 }
 function cue(text,wait=0,priority=1,action){
   clear();
   const start=performance.now()+wait*1000;
   spoken={text,start,end:start+(priority===4?1050:2400),priority,action};
   // A timer may wake slightly early. Recheck the deadline before painting.
   const pending=spoken;
   function reveal(){
     if(spoken!==pending)return;
     const left=start-performance.now();
     if(left>0)scheduled=setTimeout(reveal,Math.ceil(left));
     else refresh();
   }
   if(!demo)scheduled=setTimeout(reveal,Math.ceil(wait*1000));
 }
 const icon=(label,d)=>{q('toggle').setAttribute('aria-label',label);q('toggle').innerHTML='<svg viewBox="0 0 24 24"><path d="'+d+'"/></svg>'};
 if(!demo){
 icon('Настройки гонки','M14 5L7 12 14 19M7 12H22');q('toggle').onclick=()=>{host.hidden=true;clear()};
 q('tools').innerHTML='<p>«Тренер» сразу включает голос и подсказки по вашему кругу. После пит-стопа тренер вернётся к подсказкам на трассе. Кнопка динамика включает голос инженера. Стрелка открывает настройки голоса и тренера. В разделе «Заезд» доступны колёса, история и обычная панель.</p>';
 q('quickCoach').hidden=false;
 q('raceVoice').hidden=false;
 if(document.fullscreenEnabled){
   q('full').textContent='Полный экран';
   q('tools').appendChild(q('full'));
   q('full').addEventListener('click',()=>modal.close());
 }
 }
 function plot(f){
 if(!num(f.delta)||!num(f.t))history=[];
 else if(!history.length||f.t-history.at(-1)[0]>=.09)history.push([f.t,f.delta]);
 history=history.filter(a=>a[0]>=f.t-12);
 let lo=Math.min(...history.map(a=>a[1]),f.delta||0),hi=Math.max(...history.map(a=>a[1]),f.delta||0),span=Math.max(100,hi-lo);
 let points=history.map(([t,d])=>[236-(f.t-t)*19.3,27+(d-(lo+hi)/2)*44/span]);
 let line=points.length?'M'+points.join(' L'):'',c=!num(f.delta)?'#a3afb9':f.delta>0?'#ff675e':'#bdff43';
 q('delta').style.color=q('result').style.color=c;
 q('curve').setAttribute('stroke',c);q('curve').setAttribute('d',line);
 q('area').setAttribute('d',line?line+' V54 H'+points[0][0]+'Z':'');q('ink').setAttribute('stop-color',c);
 q('head').setAttribute('fill',c);q('head').setAttribute('cx',points.at(-1)?.[0]??-20);q('head').setAttribute('cy',points.at(-1)?.[1]??0);
 }
 function frame(m,coach,profile,lag=0){
   frameId++;
   const current=m.f,prev=latestFrame.f;
   if(current&&prev&&m.state==='running'&&latestFrame.state==='running'&&m.source===latestFrame.source&&
      current.sid===prev.sid&&current.car===prev.car&&current.lid===prev.lid&&
      Number.isInteger(prev.seq)&&Number.isInteger(current.seq)&&((current.seq-prev.seq)>>>0)>=0x80000000)return;
   observeCue(m,coach,profile);
   if(!current||m.state!=='running'||current.sid!==prev?.sid||current.gear!==prev?.gear||current.brake>=2||
      current.gas<85||current.pitActive||m.pitStop?.active||current.finished)shift=null;
   if(m.shiftNow)shift=performance.now()+350;
   if(latestFrame.source!==m.source||session!==m.f?.sid||guide!==profile)history=[];
   received=performance.now()-Math.max(m.age||0,lag||0);
   latestFrame=m;trainer=coach;guide=profile;
   readHeat(m,performance.now()-received,true);
   const f=m.state==='running'&&m.f;
   expiry=f?received+750:0;
   expired=false;
   if(f&&session!==f.sid){session=f.sid;max=0}
   if(f)max=Math.max(max,num(f.rpm)?f.rpm:0,demo?m.demoMax||0:0);
   if(key!==f?.lid){
     if(!demo){history=[];clear()}
     key=f?.lid;
   }
   if(!f||f.finished||(!demo&&(performance.now()-received>180||!coach?.locked))){
     history=[];
     if(!f||f.finished||spoken?.action||spoken?.priority===4)clear();
   }
   refresh();
 }
 function showFuel(m,f,ok,age,status){
   const strategy=ok&&!f.finished&&age<=180&&m.strategy&&
     (m.strategy.sid==null||m.strategy.sid===f.sid)&&(m.strategy.lap==null||m.strategy.lap===f.lap)?m.strategy:null;
   const valid=ok&&num(f.fuel),pct=strategy?strategy.unit!=='l':m.litres!==true;
   const p=m.strategy?null:m.plan;
   const plan=valid&&!f.finished&&p&&(p.sid==null||p.sid===f.sid)&&(p.lap==null||p.lap===f.lap)&&
     !(num(p.seq)&&num(f.seq)&&p.seq>f.seq)?p:null;
   const unit=pct?'%':' л';
   const fixed=n=>n>0&&n<.05?'<0,1':n.toFixed(1).replace('.',',');
   const amount=n=>num(n)?fixed(pct?n*100/f.capacity:n)+unit:'—';
   const fuel=strategy&&num(strategy.fuel)?fixed(strategy.fuel)+unit:amount(f.fuel);
   const laps=(strategy||plan)?.range;
   const range=num(laps)&&laps>=0?fixed(laps)+' кр.':'—';
   const field=pct?'balance_pct':'balance';
   const oldAdd=pct?plan?.add_pct:plan?.add;
   // Старые планы содержат лишь дефицит. Нулевой долив не доказывает нулевой баланс.
   const balance=strategy?strategy.balance:!plan||!(f.total>0)?null:field in plan?plan[field]:oldAdd>0?-oldAdd:null;
   const sign=balance<0?'−':balance>0?'+':'';
   const finish=num(balance)?sign+fixed(Math.abs(balance))+unit:'—';
   put('fuel',fuel);put('range',range);put('balance',finish);
   q('strategyAction').hidden=!strategy?.action;
   q('fuelTrack').hidden=!!strategy?.action;
   put('strategyAction',strategy?.action||'');
   q('balance').style.color=balance<0?'var(--red)':balance>0?'var(--green)':'';
   q('fuelbar').style.width=(valid?Math.min(100,f.fuel*100/f.capacity):0)+'%';
   if(q('fuelDetail').open){
     const source=demo||m.source==='demo'?'ДЕМО':'GT7';
     const reason=!ok?status:!valid?'Нет данных бака':f.finished?'Заезд завершён':'Недостаточно данных о расходе';
     const info=[
       'В баке · '+fuel+' · '+(valid?source+' · '+Math.round(age)+' мс':reason),
       'Запас · '+range+' · '+(range==='—'?reason:'расчёт с резервом'),
       'Баланс на финише · '+finish+' · '+(num(balance)?'расчёт':valid&&!f.finished&&!(f.total>0)?'финиш неизвестен':reason)
     ];
     put('fuelInfo',info.join('\n'));
     const details=[];
     if(plan){
       const where=({line:'на линии старта',distance:'по дистанции',profile:'по расходу эталона',
         service:'после обслуживания',threat:'при риске нехватки топлива'})[plan.source];
       const seconds=num(f.mono)&&num(plan.stamp)?Math.max(0,Math.round(f.mono-plan.stamp+age/1000)):null;
       details.push('Прогноз'+(where?' '+where:'')+(seconds!==null?' · '+seconds+' с назад':''));
       if(num(plan.rate))details.push('На круг · '+amount(plan.rate));
       if(num(plan.reserve))details.push('Резерв · '+amount(plan.reserve));
       if(plan.pit_lap>0){
         details.push('В боксы в конце круга '+plan.pit_lap,
           'При въезде · '+amount(plan.entry_fuel),'Долить · '+amount(plan.fill),'После заправки · '+amount(plan.target));
         if(plan.tyreCheck&&!finalLap(f))details.push('Проверить шины при заправке');
       }
       if(plan.reason==='multiple')details.push('Потребуется несколько остановок');
       if(plan.reason==='short'||plan.status==='save')details.push('Экономьте топливо');
       if(plan.warning)details.push(plan.warning);
     }
     put('fuelPlan',strategy?.action||details.join('\n'));
   }
   return plan;
 }
 function render(m,coach,profile){
 const now=performance.now();
 // Apex6 hides the classic main panel but still reads its values and opens
 // its dialogs. Skip only classic decoration, never the live model.
 const classic=!view.apex6?.enabled();
 const {age,ok,fresh,pt,f,change,z,mark,gap,stationTime}=model;
 if(history.length&&history.at(-1)[0]>f.t)history=[];
 put('pace',fresh&&m.estimatedLap?'≈ '+fmt(m.estimatedLap).slice(0,-2):change===null?'':'К эталону '+(change>0?'+':'')+change);
 q('pace').style.color='#65d6ff';
 const status=({pause:'Пауза',menu:'Меню GT7',waiting:'Ожидание',unconfirmed:'Нет данных',offline:'Нет связи'})[m.state]||'Данные устарели';
 put('link',m.capture?.active?'● ЗАП':demo?(m.paused?'ДЕМО':'ДЕМО'):m.source==='demo'?'ДЕМО':ok?(m.hz??'—')+' Гц':({unconfirmed:'Ожидание',stale:'Задержка'})[m.state]||status);
 q('link').style.color=!demo&&ok&&m.source==='live'?'#bdff43':'#ffd285';
 const coachOn=q('quickCoach').ariaPressed==='true';
 const coachMessage=q('quickCoach').dataset.status||(coachOn&&!pt&&ok&&!f.lid?'Жду заезд':'');
 put('vehicle',ok?m.carName||'':'');
 const track=ok&&(m.trackName??(pt&&trackTitle(profile)));
 const title=track&&track!=='Трасса не определена'&&track!=='Мой круг'?track:'';
 put('name',coachOn?'Тренер · '+(title||'ищу трассу'):title||coachMessage||'Гоночный инженер');
 q('name').title=q('name').textContent;
 put('lap',f.finished?'Финиш':f.lap>0?f.lap+(f.total?' / '+f.total:''):'—');
 const left=ok&&typeof FinishDistance!=='undefined'?FinishDistance.format(m):'—';
 put('lapsToFinish',left);
 const timeFlag=left.includes('′')?'yes':'no';
 if(q('finishLine').dataset.time!==timeFlag)q('finishLine').dataset.time=timeFlag;
 put('now',fmt(f.t*1000));put('last',fmt(f.last));put('refLabel',pt?'Эталон':'Лучший');put('ref',fmt(pt?profile.times?.[0]?.[1]:f.best));
 put('km',num(f.speed)&&f.speed<999.5?Math.round(f.speed):'—');put('gear',f.gear??'—');put('rev',f.rpm??'—');
 if(classic)bars.forEach((el,i)=>el.style.background=i<28*f.rpm/max?'#bdff43':'#344048');
 put('delta',num(f.delta)?(f.delta>0?'+':f.delta<0?'−':'')+(Math.abs(f.delta)/1000).toFixed(3):'—');
 put('result',fresh&&m.rivalGap?'🏁 '+m.rivalGap:!num(f.delta)?'':f.delta>0?'потеря':f.delta<0?'выигрыш':'ровно');
 if(classic)plot(f);
 for(const [id,bar,n] of [['gas','go',f.gas],['brake','stop',f.brake]]){
 put(id,num(n)?Math.round(n)+'%':'—');q(bar).style.width=(num(n)?Math.min(100,Math.max(0,n)):0)+'%'}
 const temps=f.tyres||[],hot=Math.max(...temps),cold=Math.min(...temps);
 const source=demo||m.source==='demo'?'ДЕМО':m.source==='replay'?'ПОВТОР':'GT7';
 put('wheelInfo',(ok&&m.serviceSummary?m.serviceSummary+' · ':'')+(ok&&m.carName?m.carName+' · ':'')+source+' · '+(fresh?Math.round(age)+' мс':'Нет свежих данных')+(ok&&num(f.speed)?' · '+Math.round(f.speed)+' км/ч':''));
 // Optional direct percentage worn, never inferred from heat or wheel speed.
 const wear=fresh&&m.source==='live'&&Array.isArray(f.tyreWearPct)&&f.tyreWearPct.length===4
   ?f.tyreWearPct.map(n=>num(n)&&n>=0&&n<=100?n:null):[];
 const hasWear=wear.some(num);
 put('wearInfo',!fresh?'Износ шин — нет свежих данных':hasWear?'Износ указан для каждого колеса':'Износ шин — в телеметрии нет данных');
 cells.forEach((el,i)=>{
 const row=el.children[4];
 const caption=hasWear?'Износ '+(num(wear[i])?Number(wear[i].toFixed(1))+'%':'—'):'';
 if(row.hidden===hasWear)row.hidden=!hasWear;
 writeText(row,caption);
 const v=f.wheelKmh?.[i],d=num(v)&&num(f.speed)?Math.round(v-f.speed):null;
 const vals=[num(v)?Math.round(v)+' км/ч':'—','Δ '+(d===null?'—':(d>0?'+':'')+d+' км/ч')];
 vals.forEach((val,j)=>writeText(el.children[j+2],val))});
 put('rubber',ok&&m.compound?m.compound:'°C');
 put('temp',fresh&&num(m.checkIn)?'≈ '+m.checkIn+' кр.':temps.length===4&&temps.every(num)?'Δ '+Math.round(hot-cold)+'°':'');
 paint(temps,fresh,m,classic);
 const plan=showFuel(context.stalePlan||!fresh?{...m,strategy:null,plan:null}:m,f,ok,age,status);
 if(!fresh||model.pit||(!pt&&(spoken?.action||spoken?.priority===4)))clear();
 const active=spoken&&now>=spoken.start&&now<spoken.end?spoken:null;
 const action=active?.action;
 const right=z?.side==='Правый';
 q('dir').setAttribute('d',z?'M10 42V23Q10 13 20 13H40M29 2L40 13 29 24':pt?'M24 44V5M8 21L24 5 40 21':'');
 q('dir').setAttribute('transform',z&&!right?'translate(48 0) scale(-1 1)':'');
 q('arrow').classList.toggle('idle',!pt);
 const words=({brake:'До торможения',soft:'До замедления',release:'До отпускания',gas:'До газа',full:'До полного газа'})[mark?.key];

 q('distance').style.color=mark&&gap<=50&&['brake','soft'].includes(mark.key)?'#ffca66':'';
 const urgent=active?.priority===4||action?.key==='lift',accent=action?.key==='lift'?'#ffb653':urgent&&['brake','soft'].includes(action?.key)?'#ff766b':'#bdff43';
 q('cue').style.color=urgent?accent:'#f6f9fb';q('arrow').style.color=q('zone').style.color=accent;
 put('zone',!ok?'Состояние':m.turnTime&&!urgent?m.turnTime:z?'Зона '+z.n+' / '+profile.zones.length+' · '+z.side+(z.chain?' · Связка '+z.chain.first+'–'+z.chain.last:z.gain?' · −'+(z.gain/1000).toFixed(2)+' с':''):m.forecast||'Гоночный инженер');
 let line=!ok?status:f.finished?'Финиш':!fresh?'Синхронизация':active?.text||m.err||m.approach||(z?z.side+' поворот':pt?'Прямая':coachOn?(coachMessage||'Поиск позиции'):m.reference?'Сравнение с эталоном':'Заезд без тренера');
 if(fresh&&m.pitStop?.active&&!active)line=m.serviceSummary||'Пит-стоп';
 if(!active&&fresh&&m.entryRisk&&m.entryRisk.zone===z?.n)line='Вход ≈ +'+m.entryRisk.excess+' км/ч';
 if(!active&&!m.approach&&fresh&&!mark&&!m.pitStop?.active){
   if(plan?.status==='pit'&&plan.pit_lap>=f.lap)line='Боксы в конце круга '+plan.pit_lap;
   if(plan?.status==='save')line='Экономьте топливо';
 }
 put('cue',line);q('cue').title=line;q('cue').style.setProperty('--size',line.length>23?'1.02em':line.length>17?'1.34em':'1.8em');q('cue').style.fontSize=line.length>24?'1.15em':line.length>17?'1.55em':'2em';
 put('mark',mark?words||'До отметки':'Запас');put('distance',mark?'≈ '+Math.round(gap):ok&&num(f.fuel)&&f.capacity>0?Math.round(f.fuel*100/f.capacity):'—');put('unit',mark?'м':num(f.fuel)&&f.capacity>0?'%':'');
 q('entry').classList.toggle('time',!pt);
 put('target',z&&stationTime<=z.entry?'Вход':pt?'Эталон сейчас':'Лучший круг');
 put('entry',z&&stationTime<=z.entry?Math.round(z.v):pt?Math.round(pt[5]):fmt(f.best));put('units',pt?'км/ч':'');
 if(dashboard?.enabled()){
   q('gear').dataset.shift=fresh&&shift>now?'yes':'no';
   try{dashboard.paint(m,model,context,{line,plan,title,coachOn,coachMessage,status,active})}
   catch{dashboard.fallback()}
 }
 if(!classic){
   try{view.apex6.frame(m,model,profile,urgent)}
   catch(error){console.error('Apex Radio UI',error);view.apex6.fallback()}
 }
 q('progress').style.width=pt&&profile.length>0?Math.min(100,pt[4]/profile.length*100)+'%':'0%';
 }
 if(!demo)setInterval(()=>{
   if(!expiry)return;
   const now=performance.now();
   if(!expired&&now-received>180){
     expired=true;clear();history=[];onStale();refresh();
   }
   if(now>=expiry)frame({state:'stale'});
   else if(context?.expiresAt&&now>=context.expiresAt||context?.summary&&now>=context.summaryUntil)refresh();
 },25);
 if(!demo&&typeof createDashboard==='function'&&document.getElementById('panelMode31')){
   try{dashboard=createDashboard({root,q,put,refresh,fmt})}
   catch{console.warn('Apex Radio · классическая панель')}
 }
 const view={position:e=>dashboard?.position(e),host,frame,refresh,clear,cancelVisual,cue,icon,q,modal,history:a=>history=a,
   // Only the visual gauge falls back to the generic range. Voice alerts still require a profile.
   tyreGauge(i,temp){
     if(!num(temp))return 'unknown';
     const [lo,hi]=ranges[i]||defaults;
     const state=thermal?.wheels[i]?.state;
     if(state==='hot'||state==='cold'||state==='ok')return state;
     return temp<lo?'cold':temp>hi?'hot':'ok';
   },
   heatValid:indices=>!!(heat&&q('heatVoice').checked&&!audioHidden()&&performance.now()-received<=180&&heat.valid(indices))};
 return view;
}
