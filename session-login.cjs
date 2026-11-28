'use strict';

// A family identifies tabs opened from the same sign-in. Only opaque identities
// and pending IPC callbacks live here. Tickets pass straight to the new tab.
class SessionLogin {
  constructor(tabs) {
    this.tabs = tabs;
    this.requests = new Map();
    this.nextRequest = 1;
  }

  inherit(tab, opener) {
    tab.opener = opener?.id;
    tab.openingFamily = opener?.family ?? opener?.openingFamily;
  }

  change(tab, kind) {
    if (!['manual', 'inherited', 'logout'].includes(kind)) return;
    const family = kind === 'inherited' ? tab.openingFamily : undefined;
    tab.openingFamily = undefined;
    tab.family = kind === 'logout' ? undefined : family ?? Symbol();
    for (const request of this.requests.values()) {
      if (request.donor === tab || request.recipient === tab) request.finish(null);
    }
  }

  take(recipient) {
    const family = recipient.openingFamily;
    if (!family || recipient.requestedLogin) return null;
    recipient.requestedLogin = true;
    const opener = this.tabs.get(recipient.opener);
    const donor = opener?.family === family ? opener :
      Array.from(this.tabs.values()).find(tab => tab.family === family);
    if (!donor) {
      recipient.openingFamily = undefined;
      return null;
    }

    const id = this.nextRequest++;
    return new Promise(resolve => {
      const finish = ticket => {
        clearTimeout(timer);
        this.requests.delete(id);
        if (!ticket) recipient.openingFamily = undefined;
        resolve(ticket);
      };
      const timer = setTimeout(() => finish(null), 6000);
      this.requests.set(id, { donor, recipient, finish });
      try {
        donor.view.webContents.send('game:issue-login-ticket', id);
      } catch {
        finish(null);
      }
    });
  }

  issued(donor, id, value) {
    const request = this.requests.get(id);
    if (!request || request.donor !== donor) return;
    request.finish(typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : null);
  }
}

module.exports = { SessionLogin };
