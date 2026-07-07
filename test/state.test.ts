import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clamp,
  loadState,
  saveState,
  getActiveWorkspace,
  switchWorkspace,
  createWorkspace,
  deleteWorkspace,
  DEFAULT_ROOT_STATE,
  DEFAULT_WORKSPACE_NAME,
  STORAGE_KEY,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
} from '../src/workspace/state.ts';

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
  const state = loadState(new MemoryStorage());
  assert.deepEqual(state, DEFAULT_ROOT_STATE);
});

test('loadState returns defaults when storage has invalid JSON', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, '{not valid json');
  assert.deepEqual(loadState(storage), DEFAULT_ROOT_STATE);
});

test('loadState returns defaults when the stored shape is invalid', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ workspaces: {}, active: 'nope' }));
  assert.deepEqual(loadState(storage), DEFAULT_ROOT_STATE);
});

test('saveState then loadState round-trips a valid state', () => {
  const storage = new MemoryStorage();
  const modified = switchWorkspace(
    createWorkspace(DEFAULT_ROOT_STATE, 'work'),
    DEFAULT_WORKSPACE_NAME,
  );
  saveState(storage, modified);
  assert.deepEqual(loadState(storage), modified);
});

test('getActiveWorkspace returns the workspace named by active', () => {
  const ws = getActiveWorkspace(DEFAULT_ROOT_STATE);
  assert.equal(ws, DEFAULT_ROOT_STATE.workspaces[DEFAULT_WORKSPACE_NAME]);
});

test('switchWorkspace changes active and throws for an unknown name', () => {
  const withWork = createWorkspace(DEFAULT_ROOT_STATE, 'work');
  const switched = switchWorkspace(withWork, DEFAULT_WORKSPACE_NAME);
  assert.equal(switched.active, DEFAULT_WORKSPACE_NAME);
  assert.throws(() => switchWorkspace(DEFAULT_ROOT_STATE, 'missing'));
});

test('createWorkspace adds a fresh workspace and activates it, rejects duplicates/empty', () => {
  const result = createWorkspace(DEFAULT_ROOT_STATE, 'work');
  assert.ok('work' in result.workspaces);
  assert.equal(result.active, 'work');
  assert.throws(() => createWorkspace(result, 'work'));
  assert.throws(() => createWorkspace(result, ''));
});

test('deleteWorkspace removes a workspace and reassigns active if needed', () => {
  const withWork = createWorkspace(DEFAULT_ROOT_STATE, 'work');
  const deleted = deleteWorkspace(withWork, 'work');
  assert.ok(!('work' in deleted.workspaces));
  assert.equal(deleted.active, DEFAULT_WORKSPACE_NAME);
});

test('deleteWorkspace throws when only one workspace remains', () => {
  assert.throws(() => deleteWorkspace(DEFAULT_ROOT_STATE, DEFAULT_WORKSPACE_NAME));
});
