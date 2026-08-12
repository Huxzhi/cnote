import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAppearance,
  applyTheme,
  normalizeThemeId,
  readAppearance,
  setBackgroundImage,
  setBackgroundOpacity,
  setTheme,
  THEMES,
} from '../src/theme.ts';
import type { StorageLike } from '../src/workspace/workspace.ts';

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
    backgroundImage: null,
    backgroundImageName: null,
    backgroundOpacity: 35,
  });
  assert.equal(readAppearance(storage).theme, 'sepia');
});

test('appearance preserves and normalizes custom background settings', () => {
  const storage = new MemoryStorage();
  const image = 'data:image/png;base64,YWJjZA==';

  setBackgroundImage(storage, image, ' mountains.png ');
  setBackgroundOpacity(storage, 120);
  setTheme(storage, 'light');

  assert.deepEqual(readAppearance(storage), {
    theme: 'light',
    backgroundImage: image,
    backgroundImageName: 'mountains.png',
    backgroundOpacity: 100,
  });
});

test('all themes provide the same variable names', () => {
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
    },
  } as HTMLElement;
  const image = 'data:image/webp;base64,YWJjZA==';

  applyAppearance(
    {
      theme: 'dark',
      backgroundImage: image,
      backgroundImageName: 'background.webp',
      backgroundOpacity: 40,
    },
    target,
  );
  assert.equal(target.dataset.customBackground, 'true');
  assert.equal(vars.get('--custom-background-image'), `url("${image}")`);
  assert.match(vars.get('--workspace-main-content')!, /60%/);

  applyAppearance(
    {
      theme: 'dark',
      backgroundImage: null,
      backgroundImageName: null,
      backgroundOpacity: 40,
    },
    target,
  );
  assert.equal(target.dataset.customBackground, undefined);
  assert.equal(vars.has('--custom-background-image'), false);
});
