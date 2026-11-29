'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const credential = /^[\w-]{43}$/;
const browserIdentity = /^[a-f0-9-]{36}$/i;

class RememberedLogin {
  constructor(safeStorage, profile, origin, platform = process.platform) {
    this.storage = safeStorage;
    this.platform = platform;
    this.origin = origin;
    this.url = new URL('/api/browser-login', origin);
    this.cookie = this.url.protocol === 'https:' ? '__Secure-iq-remember' : 'iq-local-remember';
    // Local development hosts/ports can share an Electron profile but must
    // never receive a credential that belongs to a different server.
    const issuer = createHash('sha256').update(origin).digest('hex');
    this.file = path.join(profile, 'remembered-login-' + issuer);
    this.revision = 0;
  }

  // Chromium's Linux v10 fallback uses a publicly known key. A configured keyring
  // may still be locked or unreachable, so check the actual ciphertext too.
  protectedCiphertext(bytes) {
    return Buffer.isBuffer(bytes) && bytes.length > 3 &&
      (this.platform !== 'linux' || bytes.toString('ascii', 0, 3) !== 'v10');
  }

  async available() {
    try {
      if (!await this.storage.isAsyncEncryptionAvailable()) return false;
      if (this.platform !== 'linux') return true;
      if (!['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(this.storage.getSelectedStorageBackend())) return false;
      return this.protectedCiphertext(await this.storage.encryptStringAsync('idlequest-keyring-check'));
    } catch { return false; }
  }

  request(action, browserId, ticket, token) {
    if (typeof browserId !== 'string' || !browserIdentity.test(browserId)) {
      throw new Error('Invalid browser identity');
    }
    const headers = { 'Content-Type': 'application/json', Origin: this.origin };
    if (token) headers.Cookie = this.cookie + '=' + token;
    // Use the main-process HTTP client with no renderer cookie jar or redirects.
    return fetch(this.url, {
      method: 'POST', headers, body: JSON.stringify({ action, browserId, ticket }),
      redirect: 'error', signal: AbortSignal.timeout(4_000),
    });
  }

  async restore(tab, browserId) {
    const token = await this.takeAtStartup(tab);
    if (!token) return null;
    try {
      const response = await this.request('desktop-restore', browserId, undefined, token);
      if (!this.isPending(tab) || tab.family) return null;
      if (response.status === 204) this.forget(tab, true);
      if (response.status !== 200) return null;
      const { ticket } = await response.json();
      return this.isPending(tab) && !tab.family && typeof ticket === 'string' &&
        credential.test(ticket) && ticket !== token ? ticket : null;
    } catch { return null; }
  }

  enroll(tab, browserId, ticket, restoring) {
    if (typeof ticket !== 'string' || !credential.test(ticket)) return false;
    return this.store(tab, async () => {
      const response = await this.request('enroll', browserId, ticket);
      if (response.status !== 204) return null;
      const cookie = response.headers.getSetCookie().find(value => value.startsWith(this.cookie + '='));
      return cookie?.split(';', 1)[0].slice(this.cookie.length + 1);
    }, restoring);
  }

  async takeAtStartup(tab) {
    if (!tab || tab.id !== 1 || this.attempted) return null;
    this.attempted = true;
    const revision = this.revision;
    try {
      const encrypted = fs.readFileSync(this.file);
      if (!this.protectedCiphertext(encrypted) || !await this.available()) return null;
      const { result: token } = await this.storage.decryptStringAsync(encrypted);
      if (!credential.test(token) || this.revision !== revision || tab.family) return null;
      this.pending = { tab, revision };
      return token;
    } catch { return null; }
  }

  async store(tab, readToken, restoring) {
    if (!tab?.family) return false;
    if (restoring && !this.isPending(tab)) return false;
    const family = tab.family;
    const revision = ++this.revision;
    this.pending = undefined;
    this.writing = family;
    const temp = this.file + '-' + randomUUID() + '.tmp';
    try {
      if (!await this.available()) return false;
      const token = await readToken();
      if (typeof token !== 'string' || !credential.test(token) || this.revision !== revision || tab.family !== family) return false;
      const encrypted = await this.storage.encryptStringAsync(token);
      // Logout or a newer explicit enrollment can win while the keyring prompts.
      if (!this.protectedCiphertext(encrypted) || this.revision !== revision || tab.family !== family) return false;
      fs.writeFileSync(temp, encrypted, { flag: 'wx', mode: 0o600 });
      fs.renameSync(temp, this.file);
      this.family = family;
      return true;
    } catch { return false; }
    finally {
      if (this.revision === revision) this.writing = undefined;
      try { fs.unlinkSync(temp); } catch { /* Already renamed or never created. */ }
    }
  }

  isPending(tab) {
    return this.pending?.tab === tab && this.pending.revision === this.revision;
  }

  forget(tab, expired = false) {
    if (!tab || (expired ? !this.isPending(tab) : !tab.family || (tab.family !== this.family && tab.family !== this.writing))) return false;
    try { fs.rmSync(this.file, { force: true }); }
    catch { /* Still ask the server to revoke the grant if removal failed. */ }
    this.family = undefined;
    this.writing = undefined;
    this.pending = undefined;
    this.revision++;
    return true;
  }
}

module.exports = { RememberedLogin };
