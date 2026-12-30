/** Exercise the standalone worker and its local, dynamically loaded volumes. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const local = path => readFileSync(new URL('../dist/' + path, import.meta.url));
globalThis.importScripts = (...paths) => {
  for (const path of paths) vm.runInThisContext(local(path).toString(), {filename: path});
};
globalThis.fetch = async path => new Response(local(path));
let reply;
globalThis.self = {postMessage: message => reply(message)};
await import('../dist/engine.js');
const portrait = NEBULA_PORTRAITS['emerald-spire'];
assert.equal('sha256-' + createHash('sha256').update(local(portrait.image)).digest('base64'), portrait.integrity);

const settings = {
  mode: 'volume', seed: 42871, width: 72, height: 72, time: 0, yaw: 0, pitch: 0, zoom: 1,
  params: [5,5,.52,2,1.2,1,.35,2,0,.55,1,0,1.2,.85,1],
  space: [0,.23,.28,1,1,1], side: 16,
  colors: ['#09091b','#221a44','#522e79','#ff310a','#e188d0','#f8dcf4'],
};
async function send(preset, options = {}) {
  const result = await new Promise(resolve => {
    reply = resolve;
    self.onmessage({data: {...settings, name: preset, preset, ...options}});
  });
  assert.ifError(result.error);
  return result;
}

for (const [preset, stars, frames] of [['stellar-ejecta', 0, 1], ['crimson-wings', 15, 8]]) {
  const image = await send(preset);
  assert.equal(image.stars, stars);
  assert(image.density.some(Boolean));
  assert.notDeepEqual(image.density, (await send(preset, {yaw: 1})).density);
  const {bytes} = await send(preset, {action: 'export-rfl'});
  const header = new DataView(bytes.buffer);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 7)), 'RFLNEB1');
  assert.equal(header.getUint32(24, true), frames);
  assert.equal(header.getUint32(28, true), stars);
  assert.equal(header.getUint32(64, true), bytes.length);
}
const warm = await send('stellar-ejecta');
const cool = await send('stellar-ejecta', {colors: settings.colors.with(3, '#0832ff')});
assert.deepEqual(warm.density, cool.density);
assert.notDeepEqual(warm.rgba, cool.rgba);
assert.deepEqual((await send('stellar-ejecta')).rgba, warm.rgba);
console.log('Passed browser volume previews, star tint, camera rotation, exports and portrait integrity.');
