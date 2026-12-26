'use strict';
const assert = require('node:assert/strict');
const {createHeat} = require('./web/heat.js');

function setup(tyres = [82, 82, 82, 82]) {
  const heat = createHeat();
  const m = {
    state: 'running', source: 'live', age: 0,
    f: {sid: 's', lid: 'l', mono: 0, seq: 0, tyres},
    stint: {front: 'RM', rear: 'RH', setId: 1}
  };
  const limits = [[70, 95], [70, 95], [65, 90], [65, 90]];
  function at(time, enabled = true, age = 0) {
    m.f.mono = 1000 + time;
    m.f.seq = (m.f.seq + 1) >>> 0;
    return heat.frame(m, limits.map(p => p?.slice()), age, enabled);
  }
  function until(start, end, enabled = true) {
    const events = [];
    for (let i = start; i <= end; i += .25) {
      const {alerts} = at(i, enabled);
      if (alerts.length) events.push([i, alerts]);
    }
    return events;
  }
  return {m, heat, limits, at, until};
}

{
  const {limits, at} = setup([69.9999, 95, 65, 90.0001]);
  assert.deepEqual(at(0).wheels.map(w => w.state), ['cold', 'ok', 'ok', 'hot']);
  limits[0] = null;
  limits[1] = [95, 95];
  limits[2] = [96, 80];
  limits[3] = [70, NaN];
  assert(at(.1).wheels.every(w => w.state === 'unknown'));
}

{
  const {m, at, until} = setup();
  at(0);
  m.f.tyres = [69, 96, 82, 82];
  until(.25, 1.75);
  m.f.tyres = [70, 95, 82, 82];
  assert(at(2).wheels.every(w => w.state === 'ok'));
  m.f.tyres = [69, 96, 82, 82];
  until(2.25, 4);
  assert.deepEqual(at(4.25).wheels.map(w => w.state), ['cold', 'hot', 'ok', 'ok']);
  m.f.tyres = [71.999, 93.001, 82, 82];
  assert.deepEqual(until(4.5, 8), []);
  assert.deepEqual(at(8.25).wheels.map(w => w.state), ['cold', 'hot', 'ok', 'ok']);
  m.f.tyres = [72, 93, 82, 82];
  until(8.5, 10.25);
  assert(at(10.5).wheels.every(w => w.state === 'ok'));
}

{
  const {m, heat, until, at} = setup([96, 99, 90, 91]);
  assert.deepEqual(until(0, 5), [[5, [0, 1, 3]]]);
  assert(heat.valid([0, 1, 3]));
  assert(!heat.valid([]));
  assert(!heat.valid([0, 4]));
  m.f.tyres = [95, 98, 98, 91];
  assert.equal(at(5.25).wheels[0].state, 'hot');
  assert(!heat.valid([0, 1, 3]));
  m.f.tyres[0] = 105;
  assert.deepEqual(until(5.5, 65), [[10.25, [2]], [65, [0, 1, 3]]]);
  assert.equal(at(65.25).wheels[1].seconds, 65.25);
  heat.reset();
  assert(!heat.valid([1]));
}

{
  const {m, at, limits} = setup();
  for (let i = 0; i <= 40; i++) {
    const time = i / 4;
    m.f.tyres = [70 + time, 70 - time, 81, 90 - 2*time];
    if (i === 20) {
      m.f.lid = 'next-lap';
      m.f.t = 0;
      m.f.tyres[2] = null;
      assert.equal(at(time).wheels[2].state, 'missing');
    } else if (i === 40) {
      assert.deepEqual(at(time).wheels.map(w => w.delta), [10, -10, null, -20]);
    } else assert(at(time).wheels.every(w => w.delta === null));
  }
  m.stint.front = 'RS';
  assert.deepEqual(at(10.25).wheels.map(w => w.delta), [null, null, null, -19.5]);
  limits[3] = [65, 84];
  assert.equal(at(10.5).wheels[3].delta, null);
}

{
  // A newer sequence after uint32 wrap, with reused lap time and no server clock.
  const vm = require('node:vm');
  let now = 0;
  const ctx = {performance: {now: () => now}};
  vm.runInNewContext(require('node:fs').readFileSync('web/heat.js', 'utf8'), ctx);
  const heat = ctx.createHeat();
  const m = {state: 'running', source: 'live',
    f: {seq: 0xfffffffa, sid: 's', t: 0, tyres: [98, null, null, null]}};
  const read = () => heat.frame(m, [[70, 95]]);
  for (; now < 5000; now += 250) {
    m.f.seq = (m.f.seq + 1) >>> 0;
    assert.equal(read().alerts.length, 0);
  }
  assert.equal(read().wheels[0].seconds, 4.75);
  m.f.seq++;
  assert.equal(read().alerts[0], 0);
  assert.equal(read().alerts.length, 0);
}

{
  const {m, at, until, heat} = setup([100, 80, 80, 80]);
  until(0, 4.75);
  m.pitStop = {active: true};
  assert.deepEqual(at(5).alerts, []);
  m.pitStop = {active: false, done: true, refuel: 20};
  assert.deepEqual(at(5.25).alerts, [0]);
  m.stint.setId++;
  assert.equal(at(5.5).wheels[0].seconds, 0);
  assert(!heat.valid([0]));
  assert.deepEqual(until(5.75, 10.5), [[10.5, [0]]]);
  m.f.sid = 'next';
  assert.deepEqual(until(10.75, 15.75), [[15.75, [0]]]);
}

{
  const {m, at, until, heat} = setup([100, 100, 100, 100]);
  assert.deepEqual(until(0, 5, false), []);
  assert(!heat.valid([1]));
  m.source = 'replay';
  assert.deepEqual(until(5.25, 11), []);
  m.source = 'demo';
  assert.deepEqual(until(11.25, 17), []);
  m.source = 'live';
  until(17.25, 22);
  assert.deepEqual(at(22.25, true, 181).alerts, []);
  m.f.finished = true;
  assert.deepEqual(at(22.5).alerts, []);
  assert(!heat.valid([0]));
}

{
  const {m, at, until, heat} = setup([100, 80, 80, 80]);
  until(0, 4.75);
  assert.equal(at(5, true, 750).wheels[0].state, 'missing');
  assert.deepEqual(until(5.25, 10.25), [[10.25, [0]]]);
  m.state = 'pause';
  at(10.5);
  assert(!heat.valid([0]));
  m.state = 'running';
  assert.deepEqual(until(11, 20), []);
  assert.equal(at(25).wheels[0].seconds, 0);
  m.f.tyres[0] = NaN;
  assert.equal(at(25.25).wheels[0].state, 'missing');
}

console.log('Heat profiles, hysteresis, elapsed time, trends, alerts, cooldown and service OK');
