'use strict';
// Node.js Mobile runs in its own Android process. Only the FD number and
// installed library path are process arguments. No bot secrets in the APK.
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {randomBytes} = require('node:crypto');
const {once} = require('node:events');

// During development the same relay lives in the main project.
const relay = fs.existsSync(path.join(__dirname, 'live.cjs'))
  ? path.join(__dirname, 'live.cjs')
  : path.resolve(__dirname, '../../discord-bot/live.cjs');
const fromRelay = createRequire(relay);

function parse(raw) {
  if (!Buffer.isBuffer(raw) || raw.length === 0 || raw.length > 16384) throw Error('config');
  const input = JSON.parse(raw.toString('utf8'));
  if (!input || typeof input.token !== 'string' || !/^[!-~]{20,1024}$/.test(input.token)
      || (input.owner != null && input.owner !== '' &&
          (typeof input.owner !== 'string' || !/^[1-9][0-9]{14,21}$/.test(input.owner)))
      || typeof input.channel !== 'string' || !/^[1-9][0-9]{14,21}$/.test(input.channel)
      || typeof input.secret !== 'string' || !/^[!-~]{32,256}$/.test(input.secret)
      || !Number.isInteger(input.port) || input.port < 1024 || input.port > 65535) throw Error('config');
  return input;
}

function readInput(arg) {
  if (arg !== 'stdin' && (!/^[0-9]{1,9}$/.test(arg) || Number(arg) < 3)) throw Error('pipe');
  const fd = arg==='stdin'?0:Number(arg);
  let raw;
  try {
    if (!fs.fstatSync(fd).isFIFO()) throw Error('pipe');
    raw = fs.readFileSync(fd);
    return parse(raw);
  } finally {
    if (raw) raw.fill(0);
    if(fd>2)fs.closeSync(fd);
  }
}

function loadBinding(filename, selftest) {
  // Native executables must stay in the installed lib directory. The npm
  // loader normally expects a .node file in writable package storage.
  const voiceRequire = createRequire(fromRelay.resolve('@discordjs/voice'));
  const entry = voiceRequire.resolve('@snazzah/davey');
  const target = {id:entry,filename:entry,exports:{},loaded:true,children:[]};
  if (filename) {
    if (!path.isAbsolute(filename) ||
        (process.platform === 'android' && path.basename(filename) !== 'libdavey.so')) throw Error('library');
    process.dlopen(target,filename);
    if (typeof target.exports.DAVESession !== 'function' || !target.exports.DAVE_PROTOCOL_VERSION)
      throw Error('library');
  } else if (!selftest) {
    throw Error('library');
  }
  // In the emulator-only test, an empty binding permits loading @discordjs/voice
  // for its transport and PCM tests. Production startup above always requires DAVE.
  require.cache[entry] = target;
}

function clientForRelay() {
  const {Client,Events,GatewayIntentBits:G} = fromRelay('discord.js');
  const client = new Client({intents:[G.Guilds,G.GuildVoiceStates]});
  client.on(Events.Error, () => console.error('Apex Discord connection error'));
  return client;
}

async function start(input,client) {
  const {Events} = fromRelay('discord.js');
  const {startRelay} = fromRelay(relay);
  const ready = new Promise((resolve,reject) => {
    client.once(Events.ClientReady, async () => {
      try {
        const app = await client.application.fetch();
        const owner = app.owner?.id;
        if (!owner || app.owner.members || (input.owner && input.owner !== owner)) throw Error('owner');
        const relay = startRelay(client,owner,input.channel,input.secret,()=>false,input.port,'127.0.0.1',true);
        relay.server.once('error', () => reject(Error('listener')));
        relay.server.once('listening', () => resolve(relay));
      } catch { reject(Error('ready')); }
    });
  });
  try {
    const [running] = await Promise.all([ready,client.login(input.token)]);
    return running;
  } catch {
    await client.destroy();
    throw Error('login');
  }
}

async function probe() {
  const {AudioPump,startRelay} = fromRelay(relay);
  const {WebSocket} = fromRelay('ws');
  const client = clientForRelay();
  const key = randomBytes(32).toString('hex');
  const {server} = startRelay(client,'1'.repeat(18),'2'.repeat(18),key,()=>false,0,'127.0.0.1');
  let ws,pump;
  try {
    await once(server,'listening');
    ws = new WebSocket('ws://127.0.0.1:' + server.address().port);
    await once(ws,'open');
    ws.send(JSON.stringify({secret:key}));
    const [state] = await once(ws,'message');
    if (JSON.parse(state).status !== 'off') throw Error('relay');
    ws.send('{"enabled":true}');
    const [next] = await once(ws,'message');
    if (JSON.parse(next).status !== 'waiting') throw Error('channel');
    pump = new AudioPump();
    let sent = false;
    pump.push(Buffer.alloc(1920,1),10);
    pump.step({playOpusPacket(frame){ sent = frame.length > 0; return sent; }},10);
    if (!sent) throw Error('opus');
  } finally {
    pump?.close();
    ws?.terminate();
    for (const conn of server.clients) conn.terminate();
    await new Promise(resolve => server.close(resolve));
    await client.destroy();
  }
}

async function run(arg,library) {
  if (arg === 'selftest') {
    loadBinding(library,true);
    await probe();
    console.log('Apex Discord selftest OK · relay + Opus · DAVE ' + (library?'loaded':'not tested'));
    return;
  }
  const input = readInput(arg);
  loadBinding(library,false);
  const client = clientForRelay();
  const relay = await start(input,client);
  fs.writeSync(1,Buffer.from([1]));
  const stop = () => {
    for (const conn of relay.server.clients) conn.terminate();
    relay.live.enable(false);
    relay.server.close();
    client.destroy();
  };
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
}

if (require.main === module) {
  // Never log exceptions, REST payloads or headers containing account data.
  const abort = () => {console.error('Apex Discord startup or transport failed');process.exit(1);};
  process.on('uncaughtException',abort);
  process.on('unhandledRejection',abort);
  run(process.argv[2],process.argv[3]).catch(abort);
}
module.exports = {parse,readInput,start,loadBinding,clientForRelay,probe};
