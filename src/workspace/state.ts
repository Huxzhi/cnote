export interface SidebarState {
  width: number;
  collapsed: boolean;
  activeTabId: string;
}

export interface MainAreaTab {
  id: string;
  title: string;
}

export interface MainAreaState {
  tabs: MainAreaTab[];
  activeTabId: string | null;
}

export interface WorkspaceState {
  leftSidebar: SidebarState;
  rightSidebar: SidebarState;
  mainArea: MainAreaState;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STORAGE_KEY = 'cnote:workspace';
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 600;

export const DEFAULT_STATE: WorkspaceState = {
  leftSidebar: { width: 300, collapsed: false, activeTabId: 'files' },
  rightSidebar: { width: 300, collapsed: false, activeTabId: 'outline' },
  mainArea: {
    tabs: [{ id: 'tab-1', title: 'Untitled' }],
    activeTabId: 'tab-1',
  },
};

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function mergeSidebarState(
  partial: Partial<SidebarState> | undefined,
  fallback: SidebarState,
): SidebarState {
  return {
    width:
      typeof partial?.width === 'number'
        ? clamp(partial.width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH)
        : fallback.width,
    collapsed:
      typeof partial?.collapsed === 'boolean' ? partial.collapsed : fallback.collapsed,
    activeTabId:
      typeof partial?.activeTabId === 'string' ? partial.activeTabId : fallback.activeTabId,
  };
}

function mergeMainAreaState(
  partial: Partial<MainAreaState> | undefined,
  fallback: MainAreaState,
): MainAreaState {
  if (!partial) return fallback;
  return {
    tabs: Array.isArray(partial.tabs) ? partial.tabs : fallback.tabs,
    activeTabId: partial.activeTabId !== undefined ? partial.activeTabId : fallback.activeTabId,
  };
}

export function loadState(storage: StorageLike): WorkspaceState {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw) as Partial<WorkspaceState>;
    return {
      leftSidebar: mergeSidebarState(parsed.leftSidebar, DEFAULT_STATE.leftSidebar),
      rightSidebar: mergeSidebarState(parsed.rightSidebar, DEFAULT_STATE.rightSidebar),
      mainArea: mergeMainAreaState(parsed.mainArea, DEFAULT_STATE.mainArea),
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

export function saveState(storage: StorageLike, state: WorkspaceState): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore write failures (e.g. private-browsing storage quota)
  }
}
