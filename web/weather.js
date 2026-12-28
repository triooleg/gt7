// GT7 не передаёт в этом потоке радар или влажность. Оба значения задаёт пилот.
function createWeather(root, announce) {
  const options = {
    dry: ['Сухо', 'Сухие шины по регламенту', 'Сухо'],
    damp: ['Сыро', 'Подготовьте промежуточные шины (IM)', 'Сыро · готовь IM'],
    wet: ['Мокро', 'Рекомендуются промежуточные шины (IM)', 'Мокро · IM'],
    heavy: ['Много воды', 'Рекомендуются дождевые шины (W)', 'Много воды · W']
  };
  root.innerHTML = `
    <style>
      #weather .choices{display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin:9px 0}
      #weather .minutes{grid-template-columns:repeat(4,1fr)}
      #raceSettings #weather button{padding:8px 3px;min-height:44px;min-width:0}
      #weather button[aria-pressed=true]{background:var(--lime)!important;color:#10150a!important;font-weight:700}
      #weather output{display:block;text-align:left;line-height:1.4}
    </style>
    <h3>Покрытие и шины</h3>
    <p>Выберите состояние трассы вручную по индикатору влажности GT7.</p>
    <div class="choices" role="group" aria-label="Покрытие">
      ${Object.entries(options).map(([key, [label]]) =>
        `<button type="button" data-surface="${key}">${label}</button>`).join('')}
    </div>
    <output></output>
    <p>Проверьте, доступны ли шины и разрешены ли они в этом заезде.</p>
    <b>Напомнить о дожде</b>
    <p>Оцените время по радару GT7. Таймер идёт только во время езды с открытым приложением. Покрытие не меняется автоматически.</p>
    <div class="choices minutes" role="group" aria-label="Время до дождя">
      ${[1, 3, 5, 0].map(min =>
        `<button type="button" data-min="${min}">${min ? min+' мин' : 'Отмена'}</button>`).join('')}
    </div>
    <div data-timer></div>`;

  const surfaces = root.querySelectorAll('[data-surface]');
  const timers = root.querySelectorAll('[data-min]');
  const advice = root.querySelector('output');
  const countdown = root.querySelector('[data-timer]');
  let surface = 'dry', pending = null, sid = null, previous = null;
  let remaining = 0, warned = false, status = '', lastAdvice = -Infinity;

  function render() {
    for (const button of surfaces) button.setAttribute('aria-pressed', button.dataset.surface === surface);
    advice.textContent = options[surface][1];
    const sec = Math.ceil(remaining);
    const time = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    countdown.textContent = sec ? 'До дождя по вашей оценке · ' + time : 'Таймер выключен';
    status = options[surface][2] + (sec ? ' · ☂ ' + time : '');
  }
  for (const button of surfaces) button.onclick = () => {
    if (button.dataset.surface === surface) return;
    surface = pending = button.dataset.surface;
    if (surface === 'wet' || surface === 'heavy') remaining = 0;
    render();
  };
  for (const button of timers) button.onclick = () => {
    const seconds = Number(button.dataset.min) * 60;
    if (Math.ceil(remaining) === seconds) return;
    if (!remaining || seconds > 60) warned = false;
    remaining = seconds;
    previous = null;
    render();
  };
  function reset() {
    surface = 'dry';
    pending = sid = previous = null;
    lastAdvice = -Infinity;
    remaining = 0;
    warned = false;
    render();
  }
  function frame(m, age = m.age || 0) {
    const f = m.f;
    if (sid && (m.state === 'menu' || f?.finished)) reset();
    if (m.state !== 'running' || (m.source && m.source !== 'live') || age > 180 ||
        !f?.sid || !(f.lap > 0) || f.finished || root.ownerDocument.hidden) {
      previous = null;
      return;
    }
    if (sid && sid !== f.sid) reset();
    sid = f.sid;
    // Считаем только промежутки между свежими кадрами одного заезда.
    const now = f.mono ?? performance.now() / 1000;
    const dt = previous === null ? 0 : now - previous;
    if (dt < 0) return;
    previous = now;
    if (remaining && dt <= 1) {
      const before = Math.ceil(remaining);
      remaining = Math.max(0, remaining - dt);
      if (before !== Math.ceil(remaining)) render();
      if (!remaining) {
        announce('raincheck');
        return;
      }
    }
    if (pending) {
      const key = pending;
      pending = null;
      lastAdvice = now;
      announce(key);
    } else if (remaining && remaining <= 60 && !warned && now - lastAdvice >= 5) {
      warned = true;
      announce('rainsoon');
    }
  }
  render();
  // Discord uses the driver's confirmed surface from the phone. Synchronise
  // silently: this is state restoration, not a fresh radar observation.
  function syncSurface(value){
    if(!Object.hasOwn(options,value)||surface===value)return;
    surface=value;
    pending=null;
    render();
  }
  return {frame,syncSurface, get imminent() { return remaining > 0 && remaining <= 60; }, get surface() { return surface; }, get status() { return status; }};
}

if (typeof module !== 'undefined') module.exports = {createWeather};
