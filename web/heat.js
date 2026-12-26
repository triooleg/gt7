'use strict';

// Temperatures in °C, session time in seconds, transport age in milliseconds.
const HEAT_RULES = Object.freeze({
  hysteresis: 2, confirm: 2, announce: 5, repeat: 60, trend: 10,
  sample: .1, freshMs: 180, staleMs: 750
});

function createHeat() {
  const rules = HEAT_RULES;
  const empty = () => ({state: 'missing', candidate: null, hotSince: null, samples: []});
  let wheels, lastAlert, session, source, setId, previous, seq, ready;

  function reset() {
    wheels = Array.from({length: 4}, empty);
    lastAlert = Array(4).fill(-Infinity);
    ready = Array(4).fill(false);
    session = source = setId = previous = seq = undefined;
  }
  reset();

  function trend(samples, time, value) {
    // Keep the two observations bracketing t−10 s, regardless of frame rate.
    const target = time - rules.trend;
    while (samples.length > 1 && samples[1].time <= target) samples.shift();
    if (!samples.length || time - samples.at(-1).time >= rules.sample) {
      samples.push({time, value});
    }
    const [a, b] = samples;
    if (!b || a.time > target) return null;
    return value - (a.value + (b.value - a.value) * (target - a.time) / (b.time - a.time));
  }

  function classify(w, time, temp, lo, hi) {
    // Hysteresis applies on exit. A very narrow custom band still has a midpoint.
    const margin = Math.min(rules.hysteresis, (hi - lo) / 2);
    let next = temp < lo ? 'cold' : temp > hi ? 'hot' : 'ok';
    if (next === 'ok') {
      if (w.state === 'hot' && temp > hi - margin) next = 'hot';
      if (w.state === 'cold' && temp < lo + margin) next = 'cold';
    }
    if (w.state === 'missing' || w.state === 'unknown') w.state = next;
    if (next === w.state) w.candidate = null;
    else if (next !== w.candidate) {
      w.candidate = next;
      w.since = time;
    } else if (time - w.since >= rules.confirm) {
      w.state = next;
      w.candidate = null;
    }
    // A colour retained by hysteresis does not justify a spoken alert.
    w.hotSince = temp > hi ? w.hotSince ?? time : null;
  }

  function frame(m, limits, age = 0, enabled = true) {
    const f = m.f || {}, stint = m.stint || {};
    age = Math.max(m.age ?? 0, age);
    const active = m.state === 'running' && age < rules.staleMs;
    const alerts = [];
    ready.fill(false);
    if (!active) {
      // No credit for time spent paused, offline or with a stale snapshot.
      // Preserve cooldowns until a new session or a confirmed change of tyres.
      wheels = Array.from({length: 4}, empty);
      previous = seq = undefined;
      return {wheels: wheels.map(() => ({state: 'missing', delta: null, seconds: 0})), alerts};
    }
    if (source !== m.source || session !== f.sid || setId !== stint.setId) {
      reset();
      source = m.source;
      session = f.sid;
      setId = stint.setId;
    }
    // Repainting a frame (for example after editing limits) is not a new sample.
    const same = f.seq != null && f.seq === seq;
    const time = same ? previous : Number.isFinite(f.mono) ? f.mono : performance.now() / 1000;
    if (previous != null && (time < previous || time - previous >= rules.staleMs / 1000)) {
      wheels = Array.from({length: 4}, empty);
    }
    previous = time;
    seq = f.seq;
    const audible = enabled && m.source === 'live' && !!f.sid && age <= rules.freshMs &&
      !f.finished && !f.pitActive && !m.pitStop?.active;
    const result = wheels.map((w, i) => {
      const temp = f.tyres?.[i];
      if (!Number.isFinite(temp)) {
        wheels[i] = empty();
        return {state: 'missing', delta: null, seconds: 0};
      }
      const compound = i < 2 ? stint.front : stint.rear;
      const profile = limits?.[i];
      const lo = profile?.[0], hi = profile?.[1];
      if (w.compound !== compound || lo !== w.lo || hi !== w.hi) {
        w = wheels[i] = {...empty(), compound, lo, hi};
      }
      const delta = trend(w.samples, time, temp);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(0 <= lo && lo < hi && hi <= 200)) {
        w.state = 'unknown';
        return {state: w.state, delta, seconds: 0};
      }
      classify(w, time, temp, lo, hi);
      const seconds = w.hotSince === null ? 0 : time - w.hotSince;
      ready[i] = audible && w.state === 'hot' && seconds >= rules.announce;
      if (!same && ready[i] && time - lastAlert[i] >= rules.repeat) {
        alerts.push(i);
        lastAlert[i] = time;
      }
      return {state: w.state, delta, seconds};
    });
    return {wheels: result, alerts};
  }

  function valid(indices) {
    return Array.isArray(indices) && indices.length > 0 &&
      indices.every(i => Number.isInteger(i) && ready[i] === true);
  }

  return {frame, reset, valid};
}

if (typeof module !== 'undefined') module.exports = {createHeat, HEAT_RULES};
