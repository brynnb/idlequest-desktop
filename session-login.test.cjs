'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SessionLogin } = require('./session-login.cjs');

function workspace() {
  const tabs = new Map();
  const login = new SessionLogin(tabs);
  const open = opener => {
    const ids = [];
    const view = { webContents: { send: (_channel, id) => ids.push(id) } };
    const tab = { id: tabs.size + 1, view, ids };
    tabs.set(tab.id, tab);
    login.inherit(tab, opener);
    return tab;
  };
  return { tabs, login, open };
}

test('rapid opens get individual responses only from a signed-in member of their family', async () => {
  const { login, open } = workspace();
  const first = open(), other = open();
  login.change(first, 'manual');
  login.change(other, 'manual');
  const second = open(first), third = open(second);
  const a = login.take(second), b = login.take(third);
  login.issued(other, first.ids[0], 'wrong-family');
  login.issued(first, first.ids[1], 'ticket-b');
  login.issued(first, first.ids[0], 'ticket-a');
  assert.deepEqual(await Promise.all([a, b]), ['ticket-a', 'ticket-b']);
  assert.equal(login.take(second), null);
  login.change(second, 'inherited');
  login.change(first, 'logout');
  const another = open(third);
  const c = login.take(another);
  login.issued(second, second.ids[0], 'ticket-c');
  assert.equal(await c, 'ticket-c');
});

test('manual sign-ins and logout detach only that tab and cancel outstanding replies', async () => {
  const { login, open } = workspace();
  const first = open();
  login.change(first, 'manual');
  const second = open(first), third = open(second);
  const pending = login.take(second);
  login.change(first, 'logout');
  login.issued(first, first.ids[0], 'late');
  assert.equal(await pending, null);
  login.change(first, 'manual');
  assert.equal(login.take(third), null);
  assert.equal(login.take(open(second)), null);
});

test('unavailable source leaves the recipient at ordinary login', async () => {
  const { login, open } = workspace();
  const first = open();
  assert.equal(login.take(first), null);
  login.change(first, 'manual');
  first.view.webContents.send = () => { throw new Error('detached'); };
  assert.equal(await login.take(open(first)), null);
});
