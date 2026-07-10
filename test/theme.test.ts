import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTheme,
  normalizeThemeId,
  readAppearance,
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
  assert.deepEqual(JSON.parse(storage.getItem('cnote:appearance')!), { theme: 'sepia' });
  assert.equal(readAppearance(storage).theme, 'sepia');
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
