import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clamp,
  loadState,
  saveState,
  DEFAULT_STATE,
  STORAGE_KEY,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
} from './state.ts';

class MemoryStorage {
  private store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

test('clamp restricts value to the given range', () => {
  assert.equal(clamp(250, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), 250);
  assert.equal(clamp(50, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), SIDEBAR_MIN_WIDTH);
  assert.equal(clamp(9999, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH), SIDEBAR_MAX_WIDTH);
});

test('loadState returns defaults when storage is empty', () => {
  const storage = new MemoryStorage();
  const state = loadState(storage);
  assert.deepEqual(state, DEFAULT_STATE);
});

test('loadState returns defaults when storage has invalid JSON', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, '{not valid json');
  const state = loadState(storage);
  assert.deepEqual(state, DEFAULT_STATE);
});

test('saveState then loadState round-trips a modified state', () => {
  const storage = new MemoryStorage();
  const modified = {
    ...DEFAULT_STATE,
    leftSidebar: { width: 350, collapsed: true, activeTabId: 'search' },
  };
  saveState(storage, modified);
  const reloaded = loadState(storage);
  assert.deepEqual(reloaded, modified);
});

test('loadState merges partial saved data onto defaults', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ leftSidebar: { width: 400 } }));
  const state = loadState(storage);
  assert.equal(state.leftSidebar.width, 400);
  assert.equal(state.leftSidebar.collapsed, DEFAULT_STATE.leftSidebar.collapsed);
  assert.deepEqual(state.rightSidebar, DEFAULT_STATE.rightSidebar);
});

test('loadState clamps an out-of-range width from storage', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ leftSidebar: { width: 9999 } }));
  const state = loadState(storage);
  assert.equal(state.leftSidebar.width, SIDEBAR_MAX_WIDTH);
});
