const assert = require('node:assert/strict');
const {createPitPanel} = require('./web/pit.js');

function panel() {
  const root = {
    querySelector(selector) { return this[selector] ??= {}; }
  };
  const p = createPitPanel(root);
  return {...p, root, choose(value) { root.select.value = value; root.select.onchange(); }};
}
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
  getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v)
}});
const p = panel();
const stop = {id:'one', lap:4, active:true, done:false, added:null, capacity:50, tyres:'unknown'};
p.frame({pitStop:null});
assert.equal(p.summary(), '');
p.frame({pitStop:stop});
assert.match(p.summary(), /В боксах · кр. 4 · Нет замера топлива · Шины неизвестны/);
assert.equal(p.root.select.value, 'unknown');
assert.doesNotMatch(p.root['[data-tyres]'].textContent, /заменили/);
Object.assign(stop, {added:12.5, tyres:'likely', active:false, done:true});
p.frame({pitStop:stop});
assert.match(p.summary(), /25,0% бака · Вероятна замена 4 шин/);
assert.equal(p.root.select.value, 'unknown');
assert.match(p.root['[data-tyres]'].textContent, /вероятно/);
p.frame({pitStop:stop, litres:true});
assert.match(p.summary(), /\+12,5 л/);
p.choose('RM');
assert.match(p.summary(), /RM \(вручную\)/);
assert.doesNotMatch(p.summary(), /Вероятна/);
const restored = panel();
restored.frame({pitStop:stop});
assert.equal(restored.root.select.value, 'RM');
restored.frame({pitStop:{...stop,id:'two',capacity:null}});
assert.equal(restored.root.select.value, 'unknown');
assert.match(restored.summary(), /Нет замера топлива/);
restored.choose('same');
assert.match(restored.summary(), /Без замены/);
restored.frame({pitStop:stop});
assert.equal(restored.root.select.value, 'RM');
for (const added of [undefined, null, NaN, -1, 80]) {
  restored.frame({pitStop:{...stop,added}, litres:true});
  assert.match(restored.summary(), /Нет замера топлива/);
}
restored.frame({pitStop:{...stop,added:0}, litres:true});
assert.match(restored.summary(), /0,0 л/);
restored.frame({pitStop:null});
assert.equal(restored.summary(), '');
assert.equal(restored.root['[data-stop]'].hidden, true);

Object.defineProperty(globalThis, 'localStorage', {get(){ throw Error('blocked'); }});
const blocked = panel();
blocked.frame({pitStop:stop});
blocked.choose('W');
blocked.frame({pitStop:null});
blocked.frame({pitStop:stop});
assert.match(blocked.summary(), /W \(вручную\)/);
assert.match(blocked.root['[data-note]'].textContent, /до закрытия/);
console.log('Пит-стоп, дозаправка, выбор шин и локальное хранение — OK');
