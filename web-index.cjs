'use strict';

const { createHash } = require('node:crypto');
const { isAssetPath } = require('./asset-paths.cjs');
const localContentType = /^(application\/(json|octet-stream|zip)|audio\/(mpeg|midi|wav)|image\/(ktx2|png|webp))$/;

function validLookupPaths(paths) {
  return Array.isArray(paths) && paths.length <= 128 && paths.every(p => typeof p === 'string' && p.length <= 1024);
}

// A newer web deployment can publish assets before the player updates Electron.
// Accept only the exact bytes identified by its web receipt. The client's
// existing full manifest validator runs before it offers these bytes.
function sharedWebIndex(hash, version, bytes) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) ||
      typeof version !== 'string' || version.length > 64 || !/^\d+\.\d+\.\d+$/.test(version) ||
      !(bytes instanceof Uint8Array) || bytes.length > 32 * 1024 * 1024 ||
      createHash('sha256').update(bytes).digest('hex') !== hash) return null;
  try {
    const data = JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('utf8'));
    if (data.version !== 2 || data.keyPrefix !== 'assets/' + version + '/idlequest' ||
        !data.files || typeof data.files !== 'object' || Array.isArray(data.files)) return null;
    const marker = data.files['version.txt'];
    if (marker?.key !== data.keyPrefix + '/version.txt' || marker.size !== version.length + 1 ||
        marker.sha256 !== createHash('sha256').update(version + '\n').digest('hex')) return null;
    const logical = new Map();
    const physical = new Map();
    for (const path of Object.keys(data.files)) {
      const { key, size, sha256, contentType, contentEncoding } = data.files[path];
      const name = path.toLowerCase();
      if (logical.size >= 100_000 || logical.has(name) || path.length > 1024 || typeof key !== 'string' ||
          !key.startsWith('assets/') || key.length > 1024 || !Number.isSafeInteger(size) || size < 0 ||
          typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) return null;
      logical.set(name, { path, key, size, sha256 });
      if (isAssetPath(path) && typeof contentType === 'string' && localContentType.test(contentType) &&
          (contentEncoding === undefined || contentEncoding === 'gzip')) {
        const gzip = contentEncoding === 'gzip';
        const existing = physical.get(key);
        if (existing) {
          if (existing[0].sha256 !== sha256 || existing[0].size !== size ||
              existing[0].contentType !== contentType || existing[0].gzip !== gzip) return null;
          existing.push({ path, size, sha256, contentType, gzip });
        } else {
          physical.set(key, [{ path, size, sha256, contentType, gzip }]);
        }
      }
    }
    return { hash, version, physical, lookup: paths => validLookupPaths(paths)
      ? paths.map(p => logical.get(p.toLowerCase()) ?? null) : null };
  } catch { return null; }
}

module.exports = { sharedWebIndex };
