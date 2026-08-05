import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryVault } from '../src/vault/MemoryVault.ts';
import { VaultConfigStore } from '../src/vault/config.ts';

test('load reads existing .cnote files into the snapshot; missing keys are null', async () => {
  const vault = new MemoryVault({ '.cnote/workspace.json': '{"a":1}' });
  const store = new VaultConfigStore(vault);
  await store.load();
  assert.equal(store.getItem('cnote:workspace'), '{"a":1}');
  assert.equal(store.getItem('cnote:community-plugins'), null);
  assert.equal(store.getItem('unrelated'), null);
});

test('setItem updates snapshot synchronously but only flush writes the vault (pretty JSON)', async () => {
  const vault = new MemoryVault();
  await vault.mkdir('.cnote');
  const store = new VaultConfigStore(vault);
  await store.load();
  store.setItem('cnote:workspace', '{"x":2}');
  assert.equal(store.getItem('cnote:workspace'), '{"x":2}');
  assert.equal(await vault.stat('.cnote/workspace.json'), null); // 尚未落盘
  await store.flush();
  assert.equal(await vault.read('.cnote/workspace.json'), '{\n  "x": 2\n}'); // 美化写入
});

test('ensureBaseDirs creates config dirs but no filesystem cache; ensureDefaults seeds appearance once', async () => {
  const vault = new MemoryVault();
  const store = new VaultConfigStore(vault);
  await store.ensureBaseDirs();
  assert.equal((await vault.stat('.cnote')).kind, 'folder');
  assert.equal((await vault.stat('.cnote/plugins')).kind, 'folder');
  assert.equal(await vault.stat('.cnote/cache'), null);
  await store.ensureDefaults();
  assert.equal(JSON.parse(await vault.read('.cnote/appearance.json')).theme, 'dark');
  await vault.write('.cnote/appearance.json', '{"theme":"light"}');
  await store.ensureDefaults(); // 已存在则不覆盖
  assert.equal(JSON.parse(await vault.read('.cnote/appearance.json')).theme, 'light');
});

test('plugin data round-trips under .cnote/plugins/<id>/data.json, auto-creating dirs', async () => {
  const vault = new MemoryVault();
  await vault.mkdir('.cnote');
  await vault.mkdir('.cnote/plugins');
  const store = new VaultConfigStore(vault);
  assert.equal(await store.readPluginData('recent-files'), null);
  await store.writePluginData('recent-files', ['a.md', 'b.md']);
  assert.deepEqual(await store.readPluginData('recent-files'), ['a.md', 'b.md']);
  assert.deepEqual(JSON.parse(await vault.read('.cnote/plugins/recent-files/data.json')), ['a.md', 'b.md']);
});

test('a failed flush keeps dirty config so a later flush can retry', async () => {
  class FailingVault extends MemoryVault {
    failNextWrite = true;
    override async write(path, content) {
      if (path.endsWith('/workspace.json') && this.failNextWrite) {
        this.failNextWrite = false;
        throw new Error('disk full');
      }
      return super.write(path, content);
    }
  }
  const vault = new FailingVault();
  await vault.mkdir('.cnote');
  const store = new VaultConfigStore(vault);
  store.setItem('cnote:workspace', '{"safe":true}');
  await assert.rejects(store.flush(), /disk full/);
  await store.flush();
  assert.deepEqual(JSON.parse(await vault.read('.cnote/workspace.json')), {
    safe: true,
  });
});
