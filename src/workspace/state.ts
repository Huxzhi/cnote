import type { PaneNode, LeafNode, TabsNode } from './paneModel.ts';
import { createLeaf, createTabs } from './paneModel.ts';

export interface RegionState {
  root: PaneNode;
  width: number;
  collapsed: boolean;
}

export interface RibbonState {
  hiddenItems: Record<string, boolean>;
}

export interface StoredWorkspace {
  main: RegionState;
  left: RegionState;
  right: RegionState;
  ribbon: RibbonState;
  mtime: number;
}

export interface RootState {
  workspaces: Record<string, StoredWorkspace>;
  active: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STORAGE_KEY = 'cnote:workspace';
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 600;
export const DEFAULT_WORKSPACE_NAME = 'default';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function buildDefaultRegion(titles: string[], width: number): RegionState {
  return {
    root: createTabs(titles.map((title) => createLeaf(title))),
    width,
    collapsed: false,
  };
}

function buildDefaultWorkspace(): StoredWorkspace {
  return {
    left: buildDefaultRegion(['Files', 'Search'], 300),
    right: buildDefaultRegion(['Outline', 'Backlinks'], 300),
    main: buildDefaultRegion(['Untitled'], 0),
    ribbon: { hiddenItems: {} },
    mtime: 0,
  };
}

export const DEFAULT_ROOT_STATE: RootState = {
  workspaces: { [DEFAULT_WORKSPACE_NAME]: buildDefaultWorkspace() },
  active: DEFAULT_WORKSPACE_NAME,
};

function isLeafNode(value: unknown): value is LeafNode {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    v.type === 'leaf' &&
    typeof v.state === 'object' &&
    v.state !== null &&
    typeof (v.state as Record<string, unknown>).type === 'string'
  );
}

function isTabsNode(value: unknown): value is TabsNode {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === 'tabs' &&
    typeof v.id === 'string' &&
    Array.isArray(v.children) &&
    v.children.every(isLeafNode) &&
    typeof v.activeId === 'string'
  );
}

function isPaneNode(value: unknown): value is PaneNode {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.type === 'tabs') return isTabsNode(value);
  if (v.type === 'split') {
    return (
      typeof v.id === 'string' &&
      (v.direction === 'horizontal' || v.direction === 'vertical') &&
      Array.isArray(v.children) &&
      v.children.every(isPaneNode) &&
      Array.isArray(v.sizes) &&
      v.sizes.every((size) => typeof size === 'number')
    );
  }
  return false;
}

function isRegionState(value: unknown): value is RegionState {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return isPaneNode(v.root) && typeof v.width === 'number' && typeof v.collapsed === 'boolean';
}

function isRibbonState(value: unknown): value is RibbonState {
  if (typeof value !== 'object' || value === null) return false;
  return typeof (value as Record<string, unknown>).hiddenItems === 'object';
}

function isStoredWorkspace(value: unknown): value is StoredWorkspace {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    isRegionState(v.main) &&
    isRegionState(v.left) &&
    isRegionState(v.right) &&
    isRibbonState(v.ribbon) &&
    typeof v.mtime === 'number'
  );
}

function isRootState(value: unknown): value is RootState {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.active !== 'string' || typeof v.workspaces !== 'object' || v.workspaces === null) {
    return false;
  }
  const workspaces = v.workspaces as Record<string, unknown>;
  const names = Object.keys(workspaces);
  if (names.length === 0 || !names.includes(v.active)) return false;
  return names.every((name) => isStoredWorkspace(workspaces[name]));
}

export function loadState(storage: StorageLike): RootState {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_ROOT_STATE);
    const parsed: unknown = JSON.parse(raw);
    return isRootState(parsed) ? parsed : structuredClone(DEFAULT_ROOT_STATE);
  } catch {
    return structuredClone(DEFAULT_ROOT_STATE);
  }
}

export function saveState(storage: StorageLike, state: RootState): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore write failures (e.g. private-browsing storage quota)
  }
}

export function getActiveWorkspace(root: RootState): StoredWorkspace {
  return root.workspaces[root.active];
}

export function switchWorkspace(root: RootState, name: string): RootState {
  if (!(name in root.workspaces)) {
    throw new Error(`Workspace "${name}" does not exist`);
  }
  return { ...root, active: name };
}

export function createWorkspace(root: RootState, name: string): RootState {
  if (!name || name in root.workspaces) {
    throw new Error(`Invalid or duplicate workspace name "${name}"`);
  }
  return {
    workspaces: { ...root.workspaces, [name]: buildDefaultWorkspace() },
    active: name,
  };
}

export function deleteWorkspace(root: RootState, name: string): RootState {
  const names = Object.keys(root.workspaces);
  if (names.length <= 1) {
    throw new Error('Cannot delete the only remaining workspace');
  }
  if (!(name in root.workspaces)) {
    throw new Error(`Workspace "${name}" does not exist`);
  }
  const workspaces = { ...root.workspaces };
  delete workspaces[name];
  const active = root.active === name ? [...Object.keys(workspaces)].sort()[0] : root.active;
  return { workspaces, active };
}
