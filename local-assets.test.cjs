'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { gzipSync } = require('node:zlib');
const { installLocalAssets } = require('./local-assets.cjs');
const { sharedWebIndex } = require('./web-index.cjs');

const origin = 'https://assets.idlequest.net';
const game = 'https://idlequest.net';
const version = '1.2.3';
const keyPrefix = 'assets/' + version + '/idlequest';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function row(key, bytes, contentType, contentEncoding) {
  return { key: keyPrefix + '/' + key, sha256: sha256(bytes), size: bytes.length, contentType, contentEncoding };
}

test('routes matching extractor files locally and leaves missing or different files online', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'idlequest-local-assets-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'zones'));
  await fs.mkdir(path.join(root, 'sounds_extracted'));

  const scene = Buffer.from('{"meshes":[]}');
  const packed = gzipSync(scene);
  const sound = Buffer.from('audio data');
  await fs.writeFile(path.join(root, 'zones/aliased.babylon.gz'), packed);
  await fs.writeFile(path.join(root, 'sounds_extracted/sound.wav'), sound);
  await fs.writeFile(path.join(root, 'sounds_extracted/changed.wav'), Buffer.alloc(sound.length));
  const sceneRow = row('zones/original.babylon.gz', packed, 'application/json', 'gzip');
  const soundRow = row('sounds_extracted/sound.wav', sound, 'audio/wav');
  const changedRow = row('sounds_extracted/changed.wav', sound, 'audio/wav');
  const missingRow = row('sounds_extracted/missing.wav', sound, 'audio/wav');

  const bytes = Buffer.from(JSON.stringify({ version: 2, keyPrefix, files: {
    'version.txt': row('version.txt', Buffer.from(version + '\n'), 'text/plain'),
    'zones/original.babylon.gz': sceneRow,
    'zones/aliased.babylon.gz': sceneRow,
    'sounds_extracted/sound.wav': soundRow,
    'sounds_extracted/changed.wav': changedRow,
    'sounds_extracted/missing.wav': missingRow,
  } }));
  const receipt = sha256(bytes);
  assert.equal(sharedWebIndex('0'.repeat(64), version, bytes), null);
  const index = sharedWebIndex(receipt, version, bytes);
  assert.equal(index.lookup(['zones/aliased.babylon.gz'])[0].sha256, sceneRow.sha256);

  let handler, intercept;
  const session = {
    protocol: { handle: (_scheme, callback) => { handler = callback; } },
    webRequest: { onBeforeRequest: (_filter, callback) => { intercept = callback; } },
  };
  installLocalAssets(session, root, game, id => id === 1 ? index : null);
  function request(asset, details) {
    return new Promise(resolve => intercept({
      url: origin + '/' + asset.key, initiatorOrigin: game, webContentsId: 1,
      method: 'GET', resourceType: 'xhr', ...details,
    }, resolve));
  }

  assert.deepEqual(await request(missingRow), {});
  assert.deepEqual(await request(changedRow), {});
  assert.deepEqual(await request(soundRow, { initiatorOrigin: 'https://example.org' }), {});
  assert.deepEqual(await request(soundRow, { webContentsId: 2 }), {});

  const { redirectURL: sceneURL } = await request(sceneRow);
  const sceneResponse = await handler(new Request(sceneURL));
  assert.deepEqual(Buffer.from(await sceneResponse.arrayBuffer()), scene);

  const { redirectURL: soundURL } = await request(soundRow);
  const partial = await handler(new Request(soundURL, { headers: { range: 'bytes=0-4' } }));
  assert.equal(partial.status, 206);
  assert.equal(await partial.text(), 'audio');

  await fs.unlink(path.join(root, 'sounds_extracted/sound.wav'));
  const removed = await handler(new Request(soundURL));
  assert.equal(removed.headers.get('location'), origin + '/' + soundRow.key);
  assert.deepEqual(await request(soundRow), {});
});
