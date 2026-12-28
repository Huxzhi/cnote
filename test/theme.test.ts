import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAppearance,
  applyTheme,
  exportTheme,
  getAppearanceThemeValue,
  importTheme,
  normalizeThemeId,
  readAppearance,
  resetThemeExtension,
  setBackgroundImage,
  setBackgroundOpacity,
  setTheme,
  setThemeVariable,
  THEMES,
} from '../src/theme.ts';
import type { StorageLike } from '../src/workspace/model.ts';

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

test('theme ids normalize to dark when unknown', () => {
  assert.equal(normalizeThemeId('light'), 'light');
  assert.equal(normalizeThemeId('missing'), 'dark');
});

test('appearance reads and writes the selected theme', () => {
  const storage = new MemoryStorage();
  assert.equal(readAppearance(storage).theme, 'dark');

  setTheme(storage, 'sepia');
  assert.deepEqual(JSON.parse(storage.getItem('cnote:appearance')!), {
    theme: 'sepia',
    themeExtension: null,
    backgroundImagePath: null,
    backgroundImageName: null,
    backgroundOpacity: 35,
  });
  assert.equal(readAppearance(storage).theme, 'sepia');
});

test('appearance preserves and normalizes custom background settings', () => {
  const storage = new MemoryStorage();
  const image = '.cnote/backgrounds/mountains.png';

  setBackgroundImage(storage, image, ' mountains.png ', 'blob:mountains');
  setBackgroundOpacity(storage, 120);
  setTheme(storage, 'light');

  assert.deepEqual(readAppearance(storage), {
    theme: 'light',
    themeExtension: null,
    backgroundImagePath: image,
    backgroundImageName: 'mountains.png',
    backgroundOpacity: 100,
  });
});

test('all themes provide the same variable names', () => {
  assert.deepEqual(
    THEMES.map((theme) => theme.id),
    ['dark', 'light', 'ocean', 'forest', 'rose', 'sepia', 'contrast'],
  );
  const keys = Object.keys(THEMES[0].values).sort();
  for (const theme of THEMES) {
    assert.deepEqual(Object.keys(theme.values).sort(), keys);
  }
});

test('applyTheme writes theme variables onto a target element', () => {
  const vars = new Map<string, string>();
  const target = {
    dataset: {},
    style: {
      setProperty(name: string, value: string) {
        vars.set(name, value);
      },
    },
  } as HTMLElement;

  applyTheme('contrast', target);

  assert.equal(target.dataset.theme, 'contrast');
  assert.equal(vars.get('--color-bg'), '#050505');
});

test('applyTheme syncs PWA meta[name="theme-color"] when updating document root', () => {
  const prevDoc = globalThis.document;
  let metaColor = '#1e1e1e';
  const root = {
    dataset: {},
    style: { setProperty() {}, removeProperty() { return ''; } },
  } as unknown as HTMLElement;
  globalThis.document = {
    documentElement: root,
    querySelector(selector: string) {
      if (selector !== 'meta[name="theme-color"]') return null;
      return {
        setAttribute(name: string, value: string) {
          if (name === 'content') metaColor = value;
        },
      };
    },
  } as unknown as Document;

  try {
    applyTheme('light');
    assert.equal(metaColor, '#f3f5f8');
    applyTheme('ocean');
    assert.equal(metaColor, '#101923');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('applyAppearance configures and removes the background layer', () => {
  const vars = new Map<string, string>();
  const target = {
    dataset: {},
    style: {
      setProperty(name: string, value: string) {
        vars.set(name, value);
      },
      removeProperty(name: string) {
        vars.delete(name);
        return '';
      },
      removeProperty(name: string) {
        vars.delete(name);
        return '';
      },
    },
  } as HTMLElement;
  const image = '.cnote/backgrounds/background.webp';
  const imageUrl = 'blob:background';

  applyAppearance(
    {
      theme: 'dark',
      themeExtension: null,
      backgroundImagePath: image,
      backgroundImageName: 'background.webp',
      backgroundOpacity: 40,
    },
    target,
    imageUrl,
  );
  assert.equal(target.dataset.customBackground, 'true');
  assert.equal(vars.get('--custom-background-image'), `url("${imageUrl}")`);
  assert.equal(vars.get('--custom-background-opacity'), '0.4');
  assert.equal(vars.has('--workspace-main-content'), false);

  applyAppearance(
    {
      theme: 'dark',
      themeExtension: null,
      backgroundImagePath: null,
      backgroundImageName: null,
      backgroundOpacity: 40,
    },
    target,
  );
  assert.equal(target.dataset.customBackground, undefined);
  assert.equal(vars.has('--custom-background-image'), false);
  assert.equal(vars.has('--custom-background-opacity'), false);
});

test('theme extensions override the base theme and can be reset', () => {
  const storage = new MemoryStorage();

  setTheme(storage, 'light');
  setThemeVariable(storage, '--color-accent', '#ff5500');
  setThemeVariable(storage, '--workspace-content-width', '960px');

  const customized = readAppearance(storage);
  assert.equal(getAppearanceThemeValue(customized, '--color-accent'), '#ff5500');
  assert.equal(
    getAppearanceThemeValue(customized, '--workspace-content-width'),
    '960px',
  );

  resetThemeExtension(storage);
  const reset = readAppearance(storage);
  assert.equal(reset.themeExtension, null);
  assert.equal(getAppearanceThemeValue(reset, '--color-accent'), '#4f6bed');
  assert.equal(
    getAppearanceThemeValue(reset, '--workspace-content-width'),
    '864px',
  );
});

test('theme packages export and import portable theme overrides', () => {
  const source = new MemoryStorage();
  setTheme(source, 'sepia');
  setThemeVariable(source, '--color-text', '#123456');
  setThemeVariable(source, '--workspace-control-radius', '10px');

  const target = new MemoryStorage();
  importTheme(target, exportTheme(source));

  assert.deepEqual(readAppearance(target), readAppearance(source));
});

test('theme package import rejects unknown variables and unsafe values', () => {
  const storage = new MemoryStorage();
  const base = {
    version: 1,
    name: 'Invalid',
    baseTheme: 'dark',
  };

  assert.throws(
    () => importTheme(storage, JSON.stringify({
      ...base,
      values: { '--unknown-variable': '10px' },
    })),
    /不支持的变量/,
  );
  assert.throws(
    () => importTheme(storage, JSON.stringify({
      ...base,
      values: { '--color-bg': 'url(https://example.com/a.png)' },
    })),
    /值无效/,
  );
  assert.equal(readAppearance(storage).themeExtension, null);
});

test('material overrides validate units, survive export and reset independently of base colors', () => {
  const source = new MemoryStorage();
  setTheme(source, 'light');
  setThemeVariable(source, '--workspace-glass-opacity', '95%');
  setThemeVariable(source, '--workspace-glass-blur', '0px');
  setThemeVariable(source, '--workspace-motion-duration', '0ms');
  setThemeVariable(source, '--workspace-panel-radius', '20px');
  setThemeVariable(source, '--workspace-content-opacity', '97%');
  setThemeVariable(source, '--workspace-sidebar-opacity', '80%');
  assert.throws(() => setThemeVariable(source, '--workspace-glass-opacity', '95px'));
  assert.throws(() => setThemeVariable(source, '--workspace-glass-opacity', '20%'));
  assert.throws(() => setThemeVariable(source, '--workspace-motion-duration', '301ms'));
  const target = new MemoryStorage();
  importTheme(target, exportTheme(source));
  assert.deepEqual(readAppearance(target), readAppearance(source));
  assert.equal(getAppearanceThemeValue(readAppearance(target), '--color-accent'), '#4f6bed');
  resetThemeExtension(target);
  assert.equal(getAppearanceThemeValue(readAppearance(target), '--workspace-panel-radius'), '14px');
  assert.equal(getAppearanceThemeValue(readAppearance(target), '--workspace-glass-opacity'), '88%');
});
