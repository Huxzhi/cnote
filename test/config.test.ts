import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestOpfsVault } from './support/opfs.ts';
import { VaultConfigStore } from '../src/vault/config.ts';
import { DEFAULT_VAULT_SETTINGS, readVaultSettings } from '../src/settings/vaultSettings.ts';

test('flush drains edits made during an in-flight write before resolving', async () => {
  const vault = new TestOpfsVault();
  const store = new VaultConfigStore(vault);
  await store.initialize();
  const write = vault.write.bind(vault);
  let release, started;
  const gate = new Promise<void>(resolve => { release = resolve });
  const began = new Promise<void>(resolve => { started = resolve });
  let pause = true;
  vault.write = async (path, content, options) => {
    if (path.endsWith('/workspace.json') && pause) { pause = false; started(); await gate }
    await write(path, content, options);
  };
  store.setItem('cnote:workspace', '{"version":1}');
  const pending = store.flush();
  await began;
  store.setItem('cnote:workspace', '{"version":2}');
  store.setItem('cnote:appearance', '{"theme":"light"}');
  const concurrent = store.flush();
  release();
  await Promise.all([pending, concurrent]);
  assert.equal(JSON.parse(await vault.read('.cnote/workspace.json')).version, 2);
  assert.equal(JSON.parse(await vault.read('.cnote/appearance.json')).theme, 'light');
});

test('initialize prepares .cnote and loads its configuration snapshot', async () => {
  const vault = new TestOpfsVault({ '.cnote/workspace.json': '{"a":1}' });
  const store = new VaultConfigStore(vault);
  await store.initialize();
  assert.equal(store.getItem('cnote:workspace'), '{"a":1}');
  assert.equal(store.getItem('cnote:community-plugins'), null);
  assert.ok(store.getItem('cnote:settings'));
  assert.equal(store.getItem('unrelated'), null);
});

test('setItem updates snapshot synchronously but only flush writes the vault (pretty JSON)', async () => {
  const vault = new TestOpfsVault();
  const store = new VaultConfigStore(vault);
  await store.initialize();
  store.setItem('cnote:workspace', '{"x":2}');
  assert.equal(store.getItem('cnote:workspace'), '{"x":2}');
  assert.equal(await vault.stat('.cnote/workspace.json'), null); // 尚未落盘
  await store.flush();
  assert.equal(await vault.read('.cnote/workspace.json'), '{\n  "x": 2\n}'); // 美化写入
});

test('initialize creates current config dirs and preserves an existing appearance', async () => {
  const vault = new TestOpfsVault();
  const store = new VaultConfigStore(vault);
  await store.initialize();
  assert.equal((await vault.stat('.cnote')).kind, 'folder');
  assert.equal((await vault.stat('.cnote/plugins')).kind, 'folder');
  assert.equal(await vault.stat('.cnote/cache'), null);
  assert.equal(JSON.parse(await vault.read('.cnote/appearance.json')).theme, 'dark');
  assert.deepEqual(JSON.parse(await vault.read('.cnote/settings.json')), {
    fileExcludePatterns: [
      'node_modules', '.npm', 'npm-cache', '.DS_Store', '._*', '.*',
    ],
    metadataCachePath: '.cnote/metadataCache',
  });
  await vault.write('.cnote/appearance.json', '{"theme":"light"}');
  await store.initialize();
  assert.equal(JSON.parse(await vault.read('.cnote/appearance.json')).theme, 'light');
});

test('initialize preserves and loads cross-device Vault settings', async () => {
  const vault = new TestOpfsVault({
    '.cnote/settings.json': JSON.stringify({
      fileExcludePatterns: ['node_modules', 'dist', '*.tmp'],
    }),
  });
  const store = new VaultConfigStore(vault);
  await store.initialize();

  assert.deepEqual(readVaultSettings(store), {
    ...DEFAULT_VAULT_SETTINGS,
    fileExcludePatterns: ['node_modules', 'dist', '*.tmp'],
  });
  assert.deepEqual(JSON.parse(await vault.read('.cnote/settings.json')), {
    fileExcludePatterns: ['node_modules', 'dist', '*.tmp'],
  });
});

test('plugin data round-trips under .cnote/plugins/<id>/data.json, auto-creating dirs', async () => {
  const vault = new TestOpfsVault();
  const store = new VaultConfigStore(vault);
  await store.initialize();
  assert.equal(await store.readPluginData('recent-files'), null);
  await store.writePluginData('recent-files', ['a.md', 'b.md']);
  assert.deepEqual(await store.readPluginData('recent-files'), ['a.md', 'b.md']);
  assert.deepEqual(JSON.parse(await vault.read('.cnote/plugins/recent-files/data.json')), ['a.md', 'b.md']);
});

test('a failed flush keeps dirty config so a later flush can retry', async () => {
  class FailingVault extends TestOpfsVault {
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
  const store = new VaultConfigStore(vault);
  await store.initialize();
  store.setItem('cnote:workspace', '{"safe":true}');
  await assert.rejects(store.flush(), /disk full/);
  await store.flush();
  assert.deepEqual(JSON.parse(await vault.read('.cnote/workspace.json')), {
    safe: true,
  });
});
