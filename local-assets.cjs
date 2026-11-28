'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Readable, pipeline } = require('node:stream');
const { createGunzip } = require('node:zlib');

const scheme = 'idlequest-asset';
const bundleOrigin = scheme + '://bundle';
const assetOrigin = 'https://assets.idlequest.net';

function requestKey(url) {
  if (url.search || url.hash || url.username || url.password) return;
  try {
    const parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
    if (parts.some(part => !part || part === '.' || part === '..' || /[\\/\x00-\x1f]/.test(part))) return;
    return parts.join('/');
  } catch { return; }
}

function rangeOf(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || size === 0 || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start <= end) return { start, end };
}

function createLocalAssets(directory) {
  const root = fs.existsSync(directory) ? fs.realpathSync(directory) : path.resolve(directory);
  const verified = new Map();

  async function match(entry) {
    const file = path.join(root, entry.path);
    const realFile = await fs.promises.realpath(file);
    if (!realFile.startsWith(root + path.sep)) return;
    const stat = await fs.promises.stat(realFile);
    if (!stat.isFile() || stat.size !== entry.size) return;
    const identity = [realFile, stat.ino, stat.mtimeMs, stat.ctimeMs, entry.sha256].join(':');
    if (verified.get(file) !== identity) {
      const hash = createHash('sha256');
      for await (const chunk of fs.createReadStream(realFile)) hash.update(chunk);
      if (hash.digest('hex') !== entry.sha256) return;
      verified.set(file, identity);
    }
    return realFile;
  }

  async function response(request, entry) {
    const file = await match(entry).catch(() => undefined);
    if (!file) return;
    const headers = {
      'Content-Type': entry.contentType,
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    };
    let start = 0, end = entry.size - 1, status = 200;
    if (!entry.gzip) {
      headers['Accept-Ranges'] = 'bytes';
      const range = request.headers.get('range');
      if (range) {
        const selected = rangeOf(range, entry.size);
        if (!selected) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': 'bytes */' + entry.size } });
        ({ start, end } = selected);
        headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + entry.size;
        status = 206;
      }
      headers['Content-Length'] = String(end - start + 1);
    }
    if (request.method === 'HEAD' || entry.size === 0) return new Response(null, { status, headers });
    const source = fs.createReadStream(file, { start, end, signal: request.signal });
    const body = entry.gzip ? pipeline(source, createGunzip(), () => {}) : source;
    return new Response(Readable.toWeb(body), { status, headers });
  }

  return { match, response };
}

function installLocalAssets(gameSession, directory, gameOrigin, indexForContents) {
  const local = createLocalAssets(directory);
  const entries = new Map();

  gameSession.protocol.handle(scheme, async request => {
    const url = new URL(request.url);
    const entry = url.host === 'bundle' && entries.get(requestKey(url));
    if (!entry || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
    // A file removed between interception and delivery can still load online.
    return await local.response(request, entry) ?? Response.redirect(assetOrigin + url.pathname);
  });

  gameSession.webRequest.onBeforeRequest({ urls: [assetOrigin + '/assets/*'] }, async (details, reply) => {
    if (!['GET', 'HEAD'].includes(details.method) || details.initiatorOrigin !== gameOrigin ||
        details.resourceType === 'mainFrame' || details.resourceType === 'subFrame' || details.resourceType === 'script') {
      return reply({});
    }
    const url = new URL(details.url);
    const key = requestKey(url);
    const options = url.origin === assetOrigin && indexForContents(details.webContentsId)?.physical.get(key);
    for (const entry of options || []) {
      if (await local.match(entry).catch(() => undefined)) {
        entries.set(key, entry);
        return reply({ redirectURL: bundleOrigin + url.pathname });
      }
    }
    reply({});
  });
}

module.exports = { installLocalAssets, scheme };
