const assert = require('node:assert/strict');
const { createWeather } = require('./web/weather.js');

const root = {
  ownerDocument: {hidden: false},
  output: {}, timer: {},
  querySelector(selector) { return selector === 'output' ? this.output : this.timer; },
  querySelectorAll(selector) {
    const name = selector.slice(6, -1);
    const elements = [...this.innerHTML.matchAll(new RegExp('data-' + name + '="([^"]+)"', 'g'))];
    return this[name] = elements.map(([,value]) => ({
      dataset: {[name]: value},
      setAttribute(key, val) { this[key] = String(val); }
    }));
  }
};
const messages = [];
const weather = createWeather(root, key => messages.push(key));
const surface = key => root.surface.find(b => b.dataset.surface === key).onclick();
const timer = min => root.min.find(b => +b.dataset.min === min).onclick();
let mono = 0;
function tick(count, overrides = {}, fields = {}) {
  for (let i = 0; i < count; i++) {
    weather.frame({source:'live', state:'running', ...overrides, f:{sid:'a', lap:1, mono:++mono, ...fields}});
  }
}

assert.equal(weather.surface, 'dry');
surface('damp');
tick(2,{state:'pause'});
tick(2,{source:'demo'});
tick(2,{age:181});
tick(2,{}, {lap:0});
assert.deepEqual(messages, []);
tick(5);
surface('damp');
tick(1);
surface('wet');
tick(1);
assert.match(root.output.textContent, /IM/);
surface('heavy');
tick(1);
assert.match(root.output.textContent, /дождевые/);
assert.equal(root.surface.filter(b => b['aria-pressed'] === 'true').length, 1);
surface('dry');
tick(1);
assert.deepEqual(messages.splice(0), ['damp','wet','heavy','dry']);

surface('damp');
timer(1);
tick(5);
assert.deepEqual(messages.splice(0), ['damp']);
tick(1);
assert.deepEqual(messages.splice(0), ['rainsoon']);
timer(3);
tick(120);
assert.match(weather.status, /1:01/);
tick(35,{state:'pause'});
tick(15,{state:'stale'});
root.ownerDocument.hidden = true;
tick(50);
root.ownerDocument.hidden = false;
tick(1);
mono += 30;
tick(1);
assert.deepEqual(messages, []);
tick(1);
assert.deepEqual(messages, ['rainsoon']);
timer(1);
tick(59);
assert.match(weather.status, /0:01/);
tick(10);
assert.deepEqual(messages.splice(0), ['rainsoon','raincheck']);
timer(5);
tick(10);
timer(0);
tick(310);
assert.deepEqual(messages, []);

timer(1);
tick(3);
assert.deepEqual(messages.splice(0), ['rainsoon']);
surface('wet');
tick(70);
assert.deepEqual(messages.splice(0), ['wet']);
surface('heavy');
timer(3);
tick(200, {}, {sid:'b'});
assert.deepEqual(messages, []);
assert.equal(weather.surface, 'dry');
for (const end of [{state:'menu'}, {state:'running', f:{finished:true}}]) {
  tick(1);
  surface('damp');
  timer(1);
  weather.frame(end);
  tick(65);
  assert.equal(weather.surface, 'dry');
  assert.deepEqual(messages, []);
}
weather.syncSurface('wet');
assert.equal(weather.surface,'wet');
weather.syncSurface('invalid');
assert.equal(weather.surface,'wet');
assert.deepEqual(messages, []);
console.log('Покрытие, шины, напоминания по радару и смена заезда — OK');
