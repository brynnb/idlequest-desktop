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
  assert.equal(await original.store(tab, saved, false), true);
  assert.equal(fs.statSync(original.file).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(original.file).includes(saved), false);
  assert.equal(await open('http://localhost:8171').takeAtStartup({id:1}), null);
  const next = open(), first = { id:1 };
  assert.equal(await next.takeAtStartup({id:2}), null);
  assert.equal(await next.takeAtStartup(first), saved);
  assert.equal(await next.takeAtStartup(first), null);
  first.family = Symbol();
  assert.equal(await next.store(first, rotated, true), true);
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
  assert.equal(await vault.store(first, 'a'.repeat(43), false), false);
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
  const save = vault.store(first, 'a'.repeat(43), false);
  await encrypting;
  assert.equal(vault.forget(first), true);
  release();
  assert.equal(await save, false);
  assert.equal(fs.existsSync(vault.file), false);
});
