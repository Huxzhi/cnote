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
  backgroundImage: string | null;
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
    },
  },
  {
    id: 'light',
    name: '浅色',
    values: {
      '--color-bg': '#f7f7f4',
      '--color-main-bg': '#fbfbf8',
      '--color-main-content': '#ffffff',
      '--color-sidebar-bg': '#ecece6',
      '--color-sidebar-content': '#efefea',
      '--color-surface': '#efefea',
      '--color-surface-raised': '#ffffff',
      '--color-surface-hover': '#e3e3dc',
      '--color-surface-active': '#d8d8d0',
      '--color-border': '#d1d1c8',
      '--color-border-subtle': '#e4e4dc',
      '--color-text': '#242424',
      '--color-text-muted': '#6e6e66',
      '--color-accent': '#476fd6',
      '--color-accent-contrast': '#ffffff',
      '--color-danger': '#b93a45',
      '--color-calendar-marker': 'rgba(142, 142, 147, 0.22)',
      '--color-calendar-today': '#ff3b30',
      '--color-overlay': 'rgba(0, 0, 0, 0.28)',
      '--color-drop-overlay': 'rgba(71, 111, 214, 0.18)',
      '--shadow-modal': '0 8px 32px rgba(0, 0, 0, 0.18)',
      '--shadow-popover': '0 4px 16px rgba(0, 0, 0, 0.16)',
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

function normalizeBackgroundImage(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i.test(value)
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
    backgroundImage: null,
    backgroundImageName: null,
    backgroundOpacity: DEFAULT_BACKGROUND_OPACITY,
  };
}

export function readAppearance(storage: StorageLike): AppearanceConfig {
  try {
    const raw = storage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return defaultAppearance();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const backgroundImage = normalizeBackgroundImage(parsed.backgroundImage);
    return {
      theme: normalizeThemeId(parsed.theme),
      themeExtension: normalizeThemeExtension(parsed.themeExtension),
      backgroundImage,
      backgroundImageName: backgroundImage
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
  const element = target ?? globalThis.document?.documentElement;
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
}

export function applyAppearance(
  appearance: AppearanceConfig,
  target?: HTMLElement,
): void {
  const element = target ?? globalThis.document?.documentElement;
  if (!element) return;
  applyTheme(appearance.theme, element);
  for (const [name, value] of Object.entries(
    appearance.themeExtension?.values ?? {},
  )) {
    element.style.setProperty(name, value);
  }

  if (!appearance.backgroundImage) {
    delete element.dataset.customBackground;
    element.style.removeProperty('--custom-background-image');
    element.style.removeProperty('--workspace-bg');
    element.style.removeProperty('--workspace-main-bg');
    element.style.removeProperty('--workspace-main-content');
    element.style.removeProperty('--workspace-sidebar-bg');
    element.style.removeProperty('--workspace-sidebar-content');
    element.style.removeProperty('--workspace-surface');
    return;
  }

  const surfaceOpacity = 100 - normalizeBackgroundOpacity(
    appearance.backgroundOpacity,
  );
  element.dataset.customBackground = 'true';
  element.style.setProperty(
    '--custom-background-image',
    `url("${appearance.backgroundImage}")`,
  );
  element.style.setProperty(
    '--workspace-bg',
    `color-mix(in srgb, var(--color-bg) ${surfaceOpacity}%, transparent)`,
  );
  element.style.setProperty(
    '--workspace-main-bg',
    `color-mix(in srgb, var(--color-main-bg) ${surfaceOpacity}%, transparent)`,
  );
  element.style.setProperty(
    '--workspace-main-content',
    `color-mix(in srgb, var(--color-main-content) ${surfaceOpacity}%, transparent)`,
  );
  element.style.setProperty(
    '--workspace-sidebar-bg',
    `color-mix(in srgb, var(--color-sidebar-bg) ${surfaceOpacity}%, transparent)`,
  );
  element.style.setProperty(
    '--workspace-sidebar-content',
    `color-mix(in srgb, var(--color-sidebar-content) ${surfaceOpacity}%, transparent)`,
  );
  element.style.setProperty(
    '--workspace-surface',
    `color-mix(in srgb, var(--color-surface) ${surfaceOpacity}%, transparent)`,
  );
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
  backgroundImage: string | null,
  backgroundImageName: string | null = null,
): void {
  const appearance = {
    ...readAppearance(storage),
    backgroundImage: normalizeBackgroundImage(backgroundImage),
    backgroundImageName: backgroundImage
      ? normalizeBackgroundImageName(backgroundImageName)
      : null,
  };
  writeAppearance(storage, appearance);
  applyAppearance(appearance);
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
