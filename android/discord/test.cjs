'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const {randomBytes} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const mobile = require('./mobile.cjs');
const deps = createRequire(path.resolve(__dirname, '../../discord-bot/live.cjs'));

function configuration() {
  return {owner:'1'.repeat(18),channel:'2'.repeat(18),
    token:randomBytes(32).toString('hex'),secret:randomBytes(32).toString('hex'),port:32111};
}

test('invalid or incomplete setup never enters login', () => {
  for (const invalid of [{port:0},{port:65536},{port:'10000'},{owner:'a'},{channel:'12'},
                         {secret:'x'},{token:'abc'},{token:'\t'.repeat(64)}]) {
    const raw = Buffer.from(JSON.stringify({...configuration(),...invalid}));
    assert.throws(()=>mobile.parse(raw),/config/);
  }
  assert.throws(()=>mobile.readInput('1'),/pipe/);
  assert.throws(()=>mobile.readInput('/tmp/anything'),/pipe/);
  assert.throws(()=>mobile.loadBinding(undefined,false),/library/);
  assert.throws(()=>mobile.loadBinding('relative.so',false),/library/);
});

test('Android pipe is read once and its buffer is cleared', () => {
  const data=configuration(), raw=Buffer.from(JSON.stringify(data));
  const original={fstatSync:fs.fstatSync, readFileSync:fs.readFileSync, closeSync:fs.closeSync};
  let closed=false;
  try{
    fs.fstatSync = () => ({isFIFO:()=>true});
    fs.readFileSync = () => raw;
    fs.closeSync = () => {closed=true;};
    const received = mobile.readInput('108');
    assert.ok(received.token === data.token && received.secret === data.secret);
    assert.ok(closed && raw.every(b=>b===0));
  } finally { Object.assign(fs,original); }
});

test('offline smoke: Discord client, local handshake, waiting for owner, 20 ms Opus', {timeout:15000}, async () => {
  const binary = process.platform === 'win32' && process.arch === 'x64' ?
    deps.resolve('@snazzah/davey-win32-x64-msvc') : undefined;
  mobile.loadBinding(binary,true);
  await mobile.probe();
});

test('relay rejects owner mismatch and teams; no external network', async () => {
  const {Events} = deps('discord.js');
  const data=configuration();
  for (const owner of [{id:'3'.repeat(18)}, {id:data.owner,members:[]},null]) {
    const client=mobile.clientForRelay();
    client.application={fetch:async()=>({owner})};
    client.login=async()=>client.emit(Events.ClientReady);
    await assert.rejects(mobile.start(data,client),/login/);
  }
});

test('matching owner starts a loopback-only relay; rejects bad runner key', {timeout:8000}, async () => {
  const {Events}=deps('discord.js');
  const {WebSocket}=deps('ws');
  const data=configuration(),client=mobile.clientForRelay();
  client.application={fetch:async()=>({owner:{id:data.owner}})};
  client.login=async()=>client.emit(Events.ClientReady);
  const {server}=await mobile.start({...data,port:0},client);
  try {
    const {address,port}=server.address();
    assert.equal(address,'127.0.0.1');
    const ws=new WebSocket('ws://127.0.0.1:'+port);
    await once(ws,'open');
    const closed=once(ws,'close');
    ws.send(JSON.stringify({secret:configuration().secret}));
    await closed;
  } finally {
    for (const peer of server.clients)peer.terminate();
    await new Promise(resolve=>server.close(resolve));
    await client.destroy();
  }
});

test('standalone emulator test works without installing DAVE', () => {
  const child=spawnSync(process.execPath,[require.resolve('./mobile.cjs'),'selftest'],
    {encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(child.status,0);
  assert.match(child.stdout,/selftest OK.*DAVE not tested/);
});
