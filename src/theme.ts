import type { StorageLike } from './workspace/model.ts';
import {
  getThemeSizeValue,
  normalizeThemeExtension,
  parseThemePackage,
  renameThemeExtension,
  serializeThemePackage,
  setThemeExtensionValue,
  WORKSPACE_STYLE_DEFAULTS,
  type ThemeBaseId,
  type ThemeExtension,
  type ThemeSizeControl,
  type ThemeVariableName,
} from './themeExtension.ts';

export const APPEARANCE_STORAGE_KEY = 'cnote:appearance';

export type ThemeId = ThemeBaseId;

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  values: Record<string, string>;
}

export interface AppearanceConfig {
  theme: ThemeId;
  themeExtension: ThemeExtension | null;
  backgroundImagePath: string | null;
  backgroundImageName: string | null;
  backgroundOpacity: number;
}

export const DEFAULT_BACKGROUND_OPACITY = 35;

export const THEMES: ThemeDefinition[] = [
  {
    id: 'dark',
    name: '深色',
    values: {
      '--color-bg': '#1e1e1e',
      '--color-main-bg': '#191919',
      '--color-main-content': '#1e1e1e',
      '--color-sidebar-bg': '#252525',
      '--color-sidebar-content': '#262626',
      '--color-surface': '#262626',
      '--color-surface-raised': '#2c2c2c',
      '--color-surface-hover': '#363636',
      '--color-surface-active': '#3a3a3a',
      '--color-border': '#363636',
      '--color-border-subtle': '#2c2c2c',
      '--color-text': '#dcddde',
      '--color-text-muted': '#8a8a8a',
      '--color-accent': '#7f6df2',
      '--color-accent-contrast': '#ffffff',
      '--color-danger': '#e06c75',
      '--color-calendar-marker': 'rgba(142, 142, 147, 0.28)',
      '--color-calendar-today': '#ff453a',
      '--color-overlay': 'rgba(0, 0, 0, 0.5)',
      '--color-drop-overlay': 'rgba(127, 109, 242, 0.25)',
      '--shadow-modal': '0 8px 32px rgba(0, 0, 0, 0.5)',
      '--shadow-popover': '0 4px 16px rgba(0, 0, 0, 0.4)',
      '--code-comment': '#8b949e',
      '--code-keyword': '#c678dd',
      '--code-string': '#98c379',
      '--code-string-special': '#56b6c2',
      '--code-number': '#d19a66',
      '--code-type': '#e5c07b',
      '--code-function': '#61afef',
      '--code-property': '#e06c75',
      '--code-operator': '#56b6c2',
      '--code-invalid': '#ff7b72',
    },
  },
  {
    id: 'light',
    name: '云白',
    values: {
      '--color-bg': '#f3f5f8',
      '--color-main-bg': '#f7f9fc',
      '--color-main-content': '#ffffff',
      '--color-sidebar-bg': '#e9edf3',
      '--color-sidebar-content': '#eef1f6',
      '--color-surface': '#eef1f6',
      '--color-surface-raised': '#ffffff',
      '--color-surface-hover': '#e2e7ef',
      '--color-surface-active': '#d7deea',
      '--color-border': '#cbd3df',
      '--color-border-subtle': '#e2e7ee',
      '--color-text': '#202631',
      '--color-text-muted': '#667085',
      '--color-accent': '#4f6bed',
      '--color-accent-contrast': '#ffffff',
      '--color-danger': '#c2414f',
      '--color-calendar-marker': 'rgba(102, 112, 133, 0.2)',
      '--color-calendar-today': '#e5484d',
      '--color-overlay': 'rgba(30, 41, 59, 0.28)',
      '--color-drop-overlay': 'rgba(79, 107, 237, 0.18)',
      '--shadow-modal': '0 8px 32px rgba(46, 55, 74, 0.18)',
      '--shadow-popover': '0 4px 16px rgba(46, 55, 74, 0.15)',
      '--code-comment': '#6a737d',
      '--code-keyword': '#8250df',
      '--code-string': '#116329',
      '--code-string-special': '#0550ae',
      '--code-number': '#953800',
      '--code-type': '#8a4b08',
      '--code-function': '#0550ae',
      '--code-property': '#cf222e',
      '--code-operator': '#1b7c83',
      '--code-invalid': '#a40e26',
    },
  },
  {
    id: 'ocean',
    name: '深海蓝',
    values: {
      '--color-bg': '#101923',
      '--color-main-bg': '#0b131d',
      '--color-main-content': '#111c27',
      '--color-sidebar-bg': '#142231',
      '--color-sidebar-content': '#172737',
      '--color-surface': '#172737',
      '--color-surface-raised': '#1d3042',
      '--color-surface-hover': '#243d53',
      '--color-surface-active': '#2b4963',
      '--color-border': '#29445b',
      '--color-border-subtle': '#1c3143',
      '--color-text': '#dceaf7',
      '--color-text-muted': '#89a3ba',
      '--color-accent': '#4db6e9',
      '--color-accent-contrast': '#06202e',
      '--color-danger': '#ff7184',
      '--color-calendar-marker': 'rgba(137, 163, 186, 0.28)',
      '--color-calendar-today': '#ff6577',
      '--color-overlay': 'rgba(3, 10, 18, 0.58)',
      '--color-drop-overlay': 'rgba(77, 182, 233, 0.24)',
      '--shadow-modal': '0 8px 32px rgba(2, 8, 15, 0.58)',
      '--shadow-popover': '0 4px 16px rgba(2, 8, 15, 0.46)',
      '--code-comment': '#7f9bb3',
      '--code-keyword': '#c792ea',
      '--code-string': '#8cd99f',
      '--code-string-special': '#64d2df',
      '--code-number': '#f7a66c',
      '--code-type': '#ffcb6b',
      '--code-function': '#74b9ff',
      '--code-property': '#ff7b89',
      '--code-operator': '#64d2df',
      '--code-invalid': '#ff6b7a',
    },
  },
  {
    id: 'forest',
    name: '松林绿',
    values: {
      '--color-bg': '#14201c',
      '--color-main-bg': '#0f1915',
      '--color-main-content': '#17241f',
      '--color-sidebar-bg': '#1a2a24',
      '--color-sidebar-content': '#1d3029',
      '--color-surface': '#1d3029',
      '--color-surface-raised': '#263c34',
      '--color-surface-hover': '#304b40',
      '--color-surface-active': '#38584b',
      '--color-border': '#355447',
      '--color-border-subtle': '#253d34',
      '--color-text': '#deeee7',
      '--color-text-muted': '#91aa9f',
      '--color-accent': '#67c99a',
      '--color-accent-contrast': '#082117',
      '--color-danger': '#ff7b78',
      '--color-calendar-marker': 'rgba(145, 170, 159, 0.28)',
      '--color-calendar-today': '#ff6b68',
      '--color-overlay': 'rgba(5, 15, 11, 0.58)',
      '--color-drop-overlay': 'rgba(103, 201, 154, 0.24)',
      '--shadow-modal': '0 8px 32px rgba(4, 13, 9, 0.58)',
      '--shadow-popover': '0 4px 16px rgba(4, 13, 9, 0.46)',
      '--code-comment': '#8aa69a',
      '--code-keyword': '#d39be8',
      '--code-string': '#9ed68c',
      '--code-string-special': '#68cfc4',
      '--code-number': '#ebb070',
      '--code-type': '#ebd07c',
      '--code-function': '#7bc2f5',
      '--code-property': '#f08080',
      '--code-operator': '#68cfc4',
      '--code-invalid': '#ff7b78',
    },
  },
  {
    id: 'rose',
    name: '蔷薇雾',
    values: {
      '--color-bg': '#f7f2f5',
      '--color-main-bg': '#fbf7f9',
      '--color-main-content': '#fffafd',
      '--color-sidebar-bg': '#eee5ea',
      '--color-sidebar-content': '#f2e9ee',
      '--color-surface': '#f2e9ee',
      '--color-surface-raised': '#fffafd',
      '--color-surface-hover': '#e8dce3',
      '--color-surface-active': '#decdd7',
      '--color-border': '#d7c5cf',
      '--color-border-subtle': '#eadde4',
      '--color-text': '#352a31',
      '--color-text-muted': '#776570',
      '--color-accent': '#b45178',
      '--color-accent-contrast': '#ffffff',
      '--color-danger': '#c43c55',
      '--color-calendar-marker': 'rgba(119, 101, 112, 0.2)',
      '--color-calendar-today': '#d13f5c',
      '--color-overlay': 'rgba(53, 42, 49, 0.28)',
      '--color-drop-overlay': 'rgba(180, 81, 120, 0.18)',
      '--shadow-modal': '0 8px 32px rgba(67, 44, 57, 0.18)',
      '--shadow-popover': '0 4px 16px rgba(67, 44, 57, 0.15)',
      '--code-comment': '#7c6a75',
      '--code-keyword': '#8839a8',
      '--code-string': '#2b6e3f',
      '--code-string-special': '#1e6b7b',
      '--code-number': '#a34715',
      '--code-type': '#8a5514',
      '--code-function': '#2b5da8',
      '--code-property': '#b83254',
      '--code-operator': '#1e6b7b',
      '--code-invalid': '#b3263d',
    },
  },
  {
    id: 'sepia',
    name: '暖纸',
    values: {
      '--color-bg': '#f4efe4',
      '--color-main-bg': '#fbf4e8',
      '--color-main-content': '#fffaf1',
      '--color-sidebar-bg': '#e6dac8',
      '--color-sidebar-content': '#e9dfd0',
      '--color-surface': '#e9dfd0',
      '--color-surface-raised': '#fffaf1',
      '--color-surface-hover': '#ded2c1',
      '--color-surface-active': '#d2c3ae',
      '--color-border': '#cdbfae',
      '--color-border-subtle': '#e2d6c7',
      '--color-text': '#352d25',
      '--color-text-muted': '#776b5d',
      '--color-accent': '#2f7f78',
      '--color-accent-contrast': '#ffffff',
      '--color-danger': '#a04747',
      '--color-calendar-marker': 'rgba(142, 142, 147, 0.22)',
      '--color-calendar-today': '#ff3b30',
      '--color-overlay': 'rgba(37, 28, 18, 0.28)',
      '--color-drop-overlay': 'rgba(47, 127, 120, 0.18)',
      '--shadow-modal': '0 8px 32px rgba(54, 41, 27, 0.2)',
      '--shadow-popover': '0 4px 16px rgba(54, 41, 27, 0.18)',
      '--code-comment': '#7d7061',
      '--code-keyword': '#7c3f8c',
      '--code-string': '#3c6e2e',
      '--code-string-special': '#1f6f6a',
      '--code-number': '#a84b14',
      '--code-type': '#8a5a0b',
      '--code-function': '#245c96',
      '--code-property': '#a83232',
      '--code-operator': '#1f6f6a',
      '--code-invalid': '#a02828',
    },
  },
  {
    id: 'contrast',
    name: '高对比',
    values: {
      '--color-bg': '#050505',
      '--color-main-bg': '#030303',
      '--color-main-content': '#050505',
      '--color-sidebar-bg': '#101010',
      '--color-sidebar-content': '#121212',
      '--color-surface': '#101010',
      '--color-surface-raised': '#181818',
      '--color-surface-hover': '#2b2b2b',
      '--color-surface-active': '#383838',
      '--color-border': '#6f6f6f',
      '--color-border-subtle': '#333333',
      '--color-text': '#ffffff',
      '--color-text-muted': '#c8c8c8',
      '--color-accent': '#00a3ff',
      '--color-accent-contrast': '#001018',
      '--color-danger': '#ff6675',
      '--color-calendar-marker': 'rgba(174, 174, 178, 0.32)',
      '--color-calendar-today': '#ff453a',
      '--color-overlay': 'rgba(0, 0, 0, 0.68)',
      '--color-drop-overlay': 'rgba(0, 163, 255, 0.25)',
      '--shadow-modal': '0 8px 32px rgba(0, 0, 0, 0.7)',
      '--shadow-popover': '0 4px 16px rgba(0, 0, 0, 0.65)',
      '--code-comment': '#b8b8b8',
      '--code-keyword': '#e2a8ff',
      '--code-string': '#8ef09b',
      '--code-string-special': '#72ecff',
      '--code-number': '#ffbe73',
      '--code-type': '#ffe375',
      '--code-function': '#78c8ff',
      '--code-property': '#ff8a96',
      '--code-operator': '#72ecff',
      '--code-invalid': '#ff6675',
    },
  },
];

export function normalizeThemeId(value: unknown): ThemeId {
  return THEMES.some((theme) => theme.id === value) ? (value as ThemeId) : 'dark';
}

export function normalizeBackgroundOpacity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    return DEFAULT_BACKGROUND_OPACITY;
  return Math.round(Math.min(100, Math.max(0, value)));
}

function normalizeBackgroundImagePath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return /^\.cnote\/backgrounds\/[^/\\]+$/i.test(value)
    ? value
    : null;
}

function normalizeBackgroundImageName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name ? name.slice(0, 255) : null;
}

function defaultAppearance(): AppearanceConfig {
  return {
    theme: 'dark',
    themeExtension: null,
    backgroundImagePath: null,
    backgroundImageName: null,
    backgroundOpacity: DEFAULT_BACKGROUND_OPACITY,
  };
}

export function readAppearance(storage: StorageLike): AppearanceConfig {
  try {
    const raw = storage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return defaultAppearance();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const backgroundImagePath = normalizeBackgroundImagePath(
      parsed.backgroundImagePath,
    );
    return {
      theme: normalizeThemeId(parsed.theme),
      themeExtension: normalizeThemeExtension(parsed.themeExtension),
      backgroundImagePath,
      backgroundImageName: backgroundImagePath
        ? normalizeBackgroundImageName(parsed.backgroundImageName)
        : null,
      backgroundOpacity: normalizeBackgroundOpacity(parsed.backgroundOpacity),
    };
  } catch {
    return defaultAppearance();
  }
}

export function writeAppearance(storage: StorageLike, appearance: AppearanceConfig): void {
  storage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance));
}

export function applyTheme(themeId: ThemeId, target?: HTMLElement): void {
  const root = globalThis.document?.documentElement;
  const element = target ?? root;
  if (!element) return;
  const theme = THEMES.find((item) => item.id === themeId) ?? THEMES[0];
  element.dataset.theme = theme.id;
  if (typeof element.style.removeProperty === 'function') {
    for (const name of Object.keys(WORKSPACE_STYLE_DEFAULTS))
      element.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(theme.values)) {
    element.style.setProperty(name, value);
  }
  if (element === root) {
    globalThis.document
      ?.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme.values['--color-bg']);
  }
}

export function applyAppearance(
  appearance: AppearanceConfig,
  target?: HTMLElement,
  backgroundImageUrl?: string | null,
): void {
  const element = target ?? globalThis.document?.documentElement;
  if (!element) return;
  applyTheme(appearance.theme, element);
  for (const [name, value] of Object.entries(
    appearance.themeExtension?.values ?? {},
  )) {
    element.style.setProperty(name, value);
  }

  if (!appearance.backgroundImagePath || backgroundImageUrl === null) {
    delete element.dataset.customBackground;
    element.style.removeProperty('--custom-background-image');
    element.style.removeProperty('--custom-background-opacity');
    element.style.removeProperty('--workspace-bg');
    element.style.removeProperty('--workspace-main-bg');
    element.style.removeProperty('--workspace-main-content');
    element.style.removeProperty('--workspace-sidebar-bg');
    element.style.removeProperty('--workspace-sidebar-content');
    element.style.removeProperty('--workspace-surface');
    return;
  }

  element.dataset.customBackground = 'true';
  if (backgroundImageUrl !== undefined)
    element.style.setProperty('--custom-background-image', `url("${backgroundImageUrl}")`);
  element.style.setProperty('--custom-background-opacity',
    String(normalizeBackgroundOpacity(appearance.backgroundOpacity) / 100));
}

export function setTheme(storage: StorageLike, themeId: ThemeId): void {
  const appearance = {
    ...readAppearance(storage),
    theme: normalizeThemeId(themeId),
  };
  writeAppearance(storage, appearance);
  applyAppearance(appearance);
}

export function getAppearanceThemeValue(
  appearance: AppearanceConfig,
  variable: ThemeVariableName,
): string {
  const extensionValue = appearance.themeExtension?.values[variable];
  if (extensionValue) return extensionValue;
  const theme = THEMES.find((item) => item.id === appearance.theme) ?? THEMES[0];
  return theme.values[variable] ?? WORKSPACE_STYLE_DEFAULTS[variable] ?? '';
}

export function getAppearanceThemeSize(
  appearance: AppearanceConfig,
  variable: ThemeSizeControl['variable'],
): number {
  return getThemeSizeValue(
    variable,
    getAppearanceThemeValue(appearance, variable),
  );
}

export function setThemeVariable(
  storage: StorageLike,
  variable: ThemeVariableName,
  value: string,
): void {
  const current = readAppearance(storage);
  const appearance = {
    ...current,
    themeExtension: setThemeExtensionValue(
      current.themeExtension,
      variable,
      value,
    ),
  };
  writeAppearance(storage, appearance);
  applyAppearance(appearance);
}

export function setThemeExtensionName(
  storage: StorageLike,
  name: string,
): void {
  const current = readAppearance(storage);
  writeAppearance(storage, {
    ...current,
    themeExtension: renameThemeExtension(current.themeExtension, name),
  });
}

export function resetThemeExtension(storage: StorageLike): void {
  const appearance = {
    ...readAppearance(storage),
    themeExtension: null,
  };
  writeAppearance(storage, appearance);
  applyAppearance(appearance);
}

export function exportTheme(storage: StorageLike): string {
  const appearance = readAppearance(storage);
  return serializeThemePackage(appearance.theme, appearance.themeExtension);
}

export function importTheme(storage: StorageLike, source: string): void {
  const themePackage = parseThemePackage(source);
  const appearance: AppearanceConfig = {
    ...readAppearance(storage),
    theme: themePackage.baseTheme,
    themeExtension: {
      name: themePackage.name,
      values: themePackage.values,
    },
  };
  writeAppearance(storage, appearance);
  applyAppearance(appearance);
}

export function setBackgroundImage(
  storage: StorageLike,
  backgroundImagePath: string | null,
  backgroundImageName: string | null = null,
  backgroundImageUrl?: string | null,
): void {
  const appearance = {
    ...readAppearance(storage),
    backgroundImagePath: normalizeBackgroundImagePath(backgroundImagePath),
    backgroundImageName: backgroundImagePath
      ? normalizeBackgroundImageName(backgroundImageName)
      : null,
  };
  writeAppearance(storage, appearance);
  applyAppearance(appearance, undefined, backgroundImageUrl);
}

export function setBackgroundOpacity(
  storage: StorageLike,
  backgroundOpacity: number,
): void {
  const appearance = {
    ...readAppearance(storage),
    backgroundOpacity: normalizeBackgroundOpacity(backgroundOpacity),
  };
  writeAppearance(storage, appearance);
  applyAppearance(appearance);
}
