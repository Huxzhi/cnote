export const THEME_PACKAGE_VERSION = 1 as const;

export type ThemeBaseId =
  | 'dark'
  | 'light'
  | 'ocean'
  | 'forest'
  | 'rose'
  | 'sepia'
  | 'contrast';

export type ThemeVariableName =
  | '--color-bg'
  | '--color-main-content'
  | '--color-sidebar-bg'
  | '--color-sidebar-content'
  | '--color-surface-raised'
  | '--color-border'
  | '--color-text'
  | '--color-text-muted'
  | '--color-accent'
  | '--workspace-font-size'
  | '--workspace-ribbon-width'
  | '--workspace-statusbar-height'
  | '--workspace-tab-height'
  | '--workspace-control-radius'
  | '--workspace-content-width'
  | '--workspace-divider-size'
  | '--workspace-panel-radius'
  | '--workspace-popover-radius'
  | '--workspace-panel-gap'
  | '--workspace-glass-blur'
  | '--workspace-content-opacity'
  | '--workspace-sidebar-opacity'
  | '--workspace-glass-opacity'
  | '--workspace-shadow-opacity'
  | '--workspace-motion-duration';

export interface ThemeExtension {
  name: string;
  values: Partial<Record<ThemeVariableName, string>>;
}

export interface ThemePackage extends ThemeExtension {
  version: typeof THEME_PACKAGE_VERSION;
  baseTheme: ThemeBaseId;
}

export interface ThemeColorControl {
  variable: Extract<ThemeVariableName, `--color-${string}`>;
  name: string;
  description: string;
}

export interface ThemeSizeControl {
  variable: Exclude<ThemeVariableName, `--color-${string}`>;
  name: string;
  description: string;
  min: number;
  max: number;
  step: number;
  unit: 'px' | '%' | 'ms';
}

export const DEFAULT_THEME_EXTENSION_NAME = '我的主题';

export const WORKSPACE_STYLE_DEFAULTS: Readonly<
  Partial<Record<ThemeVariableName, string>>
> = {
  '--workspace-font-size': '13px',
  '--workspace-ribbon-width': '44px',
  '--workspace-statusbar-height': '28px',
  '--workspace-tab-height': '34px',
  '--workspace-control-radius': '6px',
  '--workspace-content-width': '864px',
  '--workspace-divider-size': '4px',
  '--workspace-panel-radius': '14px',
  '--workspace-popover-radius': '16px',
  '--workspace-panel-gap': '6px',
  '--workspace-glass-blur': '20px',
  '--workspace-glass-opacity': '88%',
  '--workspace-content-opacity': '92%',
  '--workspace-sidebar-opacity': '86%',
  '--workspace-shadow-opacity': '18%',
  '--workspace-motion-duration': '160ms',
};

export const THEME_COLOR_CONTROLS: readonly ThemeColorControl[] = [
  {
    variable: '--color-bg',
    name: '工作区背景',
    description: '应用和空白区域的基础背景色',
  },
  {
    variable: '--color-main-content',
    name: '主内容背景',
    description: '编辑器和主工作区的背景色',
  },
  {
    variable: '--color-sidebar-bg',
    name: '侧栏背景',
    description: '左右侧栏外围的背景色',
  },
  {
    variable: '--color-sidebar-content',
    name: '侧栏内容背景',
    description: '侧栏标签页内容区域的背景色',
  },
  {
    variable: '--color-surface-raised',
    name: '浮层与活动项',
    description: '活动标签、菜单和浮层的背景色',
  },
  {
    variable: '--color-border',
    name: '边框',
    description: '面板、标签和控件的边界颜色',
  },
  {
    variable: '--color-text',
    name: '主要文字',
    description: '正文和主要控件的文字颜色',
  },
  {
    variable: '--color-text-muted',
    name: '次要文字',
    description: '提示、路径和非活动文字颜色',
  },
  {
    variable: '--color-accent',
    name: '强调色',
    description: '选中状态、拖拽线和主要操作颜色',
  },
];

export const THEME_SIZE_CONTROLS: readonly ThemeSizeControl[] = [
  { variable: '--workspace-content-opacity', name: '正文底色不透明度', description: '背景图片上方的正文底色（%），越高文字越清晰，100 为实色', min: 0, max: 100, step: 1, unit: '%' },
  { variable: '--workspace-sidebar-opacity', name: '侧栏底色不透明度', description: '文件树等侧栏底色（%），独立于正文和背景图片', min: 0, max: 100, step: 1, unit: '%' },
  { variable: '--workspace-panel-radius', name: '面板圆角', description: '工作区面板圆角（像素）', min: 0, max: 28, step: 1, unit: 'px' },
  { variable: '--workspace-popover-radius', name: '浮层圆角', description: '菜单与对话框圆角（像素）', min: 0, max: 28, step: 1, unit: 'px' },
  { variable: '--workspace-panel-gap', name: '面板留白', description: '工作区外缘留白（像素），设为 0 更紧凑', min: 0, max: 16, step: 1, unit: 'px' },
  { variable: '--workspace-glass-blur', name: '玻璃模糊', description: '导航和浮层背景模糊（像素），0 为关闭', min: 0, max: 32, step: 1, unit: 'px' },
  { variable: '--workspace-glass-opacity', name: '玻璃不透明度', description: '导航和浮层底色比例（%），100 为不透明', min: 70, max: 100, step: 1, unit: '%' },
  { variable: '--workspace-shadow-opacity', name: '阴影浓度', description: '浮层阴影浓度（%），0 为关闭', min: 0, max: 40, step: 1, unit: '%' },
  { variable: '--workspace-motion-duration', name: '动效时长', description: '控件反馈时长（毫秒），0 为关闭', min: 0, max: 300, step: 10, unit: 'ms' },
  {
    variable: '--workspace-font-size',
    name: '界面字号',
    description: 'Workspace 的基础字号（像素）',
    min: 11,
    max: 18,
    step: 1,
    unit: 'px',
  },
  {
    variable: '--workspace-content-width',
    name: '正文最大宽度',
    description: 'Markdown 正文居中显示的最大宽度（像素）',
    min: 560,
    max: 1400,
    step: 8,
    unit: 'px',
  },
  {
    variable: '--workspace-ribbon-width',
    name: '功能栏宽度',
    description: '左侧 Ribbon 的宽度（像素）',
    min: 38,
    max: 64,
    step: 1,
    unit: 'px',
  },
  {
    variable: '--workspace-tab-height',
    name: '标签栏高度',
    description: 'Workspace 标签栏的高度（像素）',
    min: 28,
    max: 46,
    step: 1,
    unit: 'px',
  },
  {
    variable: '--workspace-statusbar-height',
    name: '状态栏高度',
    description: '右下角状态栏的高度（像素）',
    min: 22,
    max: 40,
    step: 1,
    unit: 'px',
  },
  {
    variable: '--workspace-control-radius',
    name: '控件圆角',
    description: '标签、按钮和浮层的圆角（像素）',
    min: 0,
    max: 16,
    step: 1,
    unit: 'px',
  },
  {
    variable: '--workspace-divider-size',
    name: '分隔条宽度',
    description: '面板拖拽分隔条的可操作宽度（像素）',
    min: 2,
    max: 10,
    step: 1,
    unit: 'px',
  },
];

const BASE_THEME_IDS: readonly ThemeBaseId[] = [
  'dark',
  'light',
  'ocean',
  'forest',
  'rose',
  'sepia',
  'contrast',
];
const COLOR_VARIABLES = new Set<ThemeVariableName>(
  THEME_COLOR_CONTROLS.map((control) => control.variable),
);
const SIZE_CONTROLS = new Map<ThemeVariableName, ThemeSizeControl>(
  THEME_SIZE_CONTROLS.map((control) => [control.variable, control]),
);
const THEME_VARIABLES = new Set<ThemeVariableName>([
  ...COLOR_VARIABLES,
  ...SIZE_CONTROLS.keys(),
]);
const COLOR_PATTERN = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i;

export function normalizeThemeExtension(value: unknown): ThemeExtension | null {
  if (!isRecord(value)) return null;
  const values = normalizeThemeValues(value.values);
  if (!values) return null;
  return {
    name: normalizeThemeName(value.name),
    values,
  };
}

export function parseThemePackage(source: string): ThemePackage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error('主题文件不是有效的 JSON。');
  }
  if (!isRecord(parsed) || parsed.version !== THEME_PACKAGE_VERSION)
    throw new Error(`只支持版本 ${THEME_PACKAGE_VERSION} 的 cnote 主题。`);
  if (!BASE_THEME_IDS.includes(parsed.baseTheme as ThemeBaseId))
    throw new Error('主题文件的基础主题无效。');
  if (!isRecord(parsed.values)) throw new Error('主题文件缺少样式变量。');

  const values: Partial<Record<ThemeVariableName, string>> = {};
  for (const [name, value] of Object.entries(parsed.values)) {
    if (!THEME_VARIABLES.has(name as ThemeVariableName))
      throw new Error(`主题文件包含不支持的变量：${name}`);
    const normalized = normalizeThemeVariableValue(
      name as ThemeVariableName,
      value,
    );
    if (!normalized) throw new Error(`主题变量 ${name} 的值无效。`);
    values[name as ThemeVariableName] = normalized;
  }
  return {
    version: THEME_PACKAGE_VERSION,
    name: normalizeThemeName(parsed.name),
    baseTheme: parsed.baseTheme as ThemeBaseId,
    values,
  };
}

export function serializeThemePackage(
  baseTheme: ThemeBaseId,
  extension: ThemeExtension | null,
): string {
  const themePackage: ThemePackage = {
    version: THEME_PACKAGE_VERSION,
    name: extension?.name ?? DEFAULT_THEME_EXTENSION_NAME,
    baseTheme,
    values: extension?.values ?? {},
  };
  return `${JSON.stringify(themePackage, null, 2)}\n`;
}

export function setThemeExtensionValue(
  extension: ThemeExtension | null,
  variable: ThemeVariableName,
  value: string,
): ThemeExtension {
  const normalized = normalizeThemeVariableValue(variable, value);
  if (!normalized) throw new Error(`主题变量 ${variable} 的值无效。`);
  return {
    name: extension?.name ?? DEFAULT_THEME_EXTENSION_NAME,
    values: {
      ...extension?.values,
      [variable]: normalized,
    },
  };
}

export function renameThemeExtension(
  extension: ThemeExtension | null,
  name: string,
): ThemeExtension {
  return {
    name: normalizeThemeName(name),
    values: extension?.values ?? {},
  };
}

export function getThemeSizeValue(
  variable: ThemeSizeControl['variable'],
  value: string,
): number {
  const control = SIZE_CONTROLS.get(variable);
  const parsed = Number.parseFloat(value);
  return control && Number.isFinite(parsed) ? parsed : 0;
}

function normalizeThemeValues(
  value: unknown,
): Partial<Record<ThemeVariableName, string>> | null {
  if (!isRecord(value)) return null;
  const values: Partial<Record<ThemeVariableName, string>> = {};
  for (const [name, rawValue] of Object.entries(value)) {
    if (!THEME_VARIABLES.has(name as ThemeVariableName)) continue;
    const normalized = normalizeThemeVariableValue(
      name as ThemeVariableName,
      rawValue,
    );
    if (normalized) values[name as ThemeVariableName] = normalized;
  }
  return values;
}

function normalizeThemeVariableValue(
  variable: ThemeVariableName,
  value: unknown,
): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  if (COLOR_VARIABLES.has(variable))
    return COLOR_PATTERN.test(normalized) ? normalized : null;
  const control = SIZE_CONTROLS.get(variable);
  if (!control) return null;
  const match = /^(\d+(?:\.\d+)?)(px|%|ms)$/.exec(normalized);
  if (!match || match[2] !== control.unit) return null;
  const number = Number(match[1]);
  if (!Number.isFinite(number) || number < control.min || number > control.max)
    return null;
  return `${number}${control.unit}`;
}

function normalizeThemeName(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_THEME_EXTENSION_NAME;
  return value.trim().slice(0, 80) || DEFAULT_THEME_EXTENSION_NAME;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
