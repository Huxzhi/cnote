import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../src/workspace/workspace.ts';
import { App } from '../src/app.ts';
import { MemoryVault } from '../src/vault/vault.ts';

class MemoryStorage {
  store = new Map();
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null; }
  setItem(key, value) { this.store.set(key, value); }
}

function makeApp() {
  const ws = new Workspace(new MemoryStorage());
  return { ws, app: new App(ws) };
}

function markdownPaths(ws) {
  return ws
    .listLeaves()
    .filter((l) => l.view.type === 'markdown')
    .map((l) => l.view.state?.path);
}

test('setVault stores the vault and triggers vault-changed', () => {
  const { app } = makeApp();
  const got = [];
  app.on('vault-changed', (v) => got.push(v));
  const vault = new MemoryVault();
  app.setVault(vault);
  assert.equal(app.getVault(), vault);
  assert.deepEqual(got, [vault]);
});

test('openFile dedupes; openViewTab dedupes', () => {
  const { ws, app } = makeApp();
  app.openFile('a.md');
  app.openFile('a.md');
  assert.deepEqual(markdownPaths(ws), ['a.md']);
  app.openViewTab('settings', '设置');
  app.openViewTab('settings', '设置');
  assert.equal(ws.listLeaves().filter((l) => l.view.type === 'settings').length, 1);
});

test('renaming an open file moves its leaf; deleting closes it', async () => {
  const { ws, app } = makeApp();
  const vault = new MemoryVault({ 'a.md': 'A', 'b.md': 'B' });
  app.setVault(vault);
  app.openFile('a.md');
  await vault.rename('a.md', 'c.md');
  assert.deepEqual(markdownPaths(ws), ['c.md']);
  app.openFile('b.md');
  await vault.remove('b.md');
  assert.deepEqual(markdownPaths(ws), ['c.md']);
});
