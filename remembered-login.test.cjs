'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { RememberedLogin } = require('./remembered-login.cjs');

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'idlequest-keyring-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async text => Buffer.concat([Buffer.from('v11'),Buffer.from(text).reverse()]),
    decryptStringAsync: async data => ({ result: Buffer.from(data.subarray(3)).reverse().toString() }),
  };
  const open = (origin = 'https://game.example') => new RememberedLogin(storage,folder,origin,'linux');
  return { storage, open };
}

test('restores one first tab only, rotates the encrypted file and respects explicit logout within a family', async t => {
  const { open } = fixture(t);
  const saved = 'a'.repeat(42) + 'b', rotated = 'c'.repeat(42) + 'd';
  const original = open(), tab = { id:1, family: Symbol() };
  assert.equal(await original.store(tab, async () => saved, false), true);
  assert.equal(fs.statSync(original.file).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(original.file).includes(saved), false);
  assert.equal(await open('http://localhost:8171').takeAtStartup({id:1}), null);
  const next = open(), first = { id:1 };
  assert.equal(await next.takeAtStartup({id:2}), null);
  assert.equal(await next.takeAtStartup(first), saved);
  assert.equal(await next.takeAtStartup(first), null);
  first.family = Symbol();
  assert.equal(await next.store(first, async () => rotated, true), true);
  assert.equal(next.forget({ id:3, family:Symbol() }), false);
  assert.equal(await open().takeAtStartup({id:1}), rotated);
  assert.equal(next.forget({ id:2, family:first.family }), true);
  assert.equal(await open().takeAtStartup({id:1}), null);
});

test('refuses basic_text, locked stores and the Linux public fallback ciphertext', async t => {
  const { storage, open } = fixture(t);
  const vault = open(), first = { id:1, family:Symbol() };
  storage.getSelectedStorageBackend = () => 'basic_text';
  assert.equal(await vault.available(), false);
  storage.getSelectedStorageBackend = () => 'gnome_libsecret';
  storage.encryptStringAsync = async () => Buffer.from('v10-insecure-fallback');
  assert.equal(await vault.available(), false);
  assert.equal(await vault.store(first, async () => 'a'.repeat(43), false), false);
  storage.isAsyncEncryptionAvailable = async () => { throw new Error('locked'); };
  assert.equal(await vault.available(), false);
  assert.equal(fs.existsSync(vault.file), false);
});

test('a late keyring reply cannot restore a file forgotten while it was being written', async t => {
  const { storage, open } = fixture(t);
  const vault = open(), first = { id: 1, family: Symbol() };
  let release, started;
  const encrypting = new Promise(resolve => { started = resolve; });
  const paused = new Promise(resolve => { release = resolve; });
  storage.encryptStringAsync = async text => {
    if (text.length === 43) { started(); await paused; }
    return Buffer.from('v11' + text);
  };
  const save = vault.store(first, async () => 'a'.repeat(43), false);
  await encrypting;
  assert.equal(vault.forget(first), true);
  release();
  assert.equal(await save, false);
  assert.equal(fs.existsSync(vault.file), false);
});

test('desktop IPC methods exchange handoffs and keep reusable credentials in main', async t => {
  const { open } = fixture(t);
  const browserId = '239091d8-f865-4397-bdd6-1b8322bbc6e1';
  const enrollmentTicket = 'e'.repeat(43);
  const restoreTicket = 'r'.repeat(43);
  const saved = 'a'.repeat(43);
  const rotated = 'b'.repeat(43);
  const vault = open();
  let value = saved;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'https://game.example/api/browser-login');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Origin, 'https://game.example');
    const body = JSON.parse(options.body);
    assert.equal(body.browserId, browserId);
    if (body.action === 'enroll') {
      assert.equal(body.ticket, enrollmentTicket);
      assert.equal(options.headers.Cookie, undefined);
      return new Response(null, { status: 204, headers: {
        'Set-Cookie': '__Secure-iq-remember=' + value + '; Secure; HttpOnly',
      } });
    }
    assert.equal(body.action, 'desktop-restore');
    assert.equal(body.ticket, undefined);
    assert.equal(options.headers.Cookie, '__Secure-iq-remember=' + value);
    return Response.json({ ticket: restoreTicket });
  });
  assert.equal(await vault.enroll({id: 1, family: Symbol()}, browserId, enrollmentTicket, false), true);
  const restarted = open(), tab = { id: 1 };
  assert.equal(await restarted.restore(tab, browserId), restoreTicket);
  tab.family = Symbol();
  value = rotated;
  assert.equal(await restarted.enroll(tab, browserId, enrollmentTicket, true), true);
  assert.equal(await open().restore({id: 1}, browserId), restoreTicket);
  assert.equal(restarted.forget(tab), true);
  assert.equal(await open().restore({id: 1}, browserId), null);
});
