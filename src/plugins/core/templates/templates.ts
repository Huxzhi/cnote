import { PluginSettingTab, Setting } from '../../../settings/index.ts'
import { basename, joinPath } from '../../../vault/adapters/VaultAdapter.ts'
import type { Vault } from '../../../vault/vault.ts'
import { Plugin } from '../../plugins.ts'

const DEFAULT_TEMPLATE_FOLDER = 'Templates'

export interface TemplateInfo {
  /** 相对于模板目录的路径。 */
  path: string
  name: string
}

export interface TemplateContext {
  title?: string
  date?: Date
  variables?: Readonly<Record<string, string>>
}

export interface TemplatesApi {
  getTemplateFolder(): string
  setTemplateFolder(folder: string): Promise<void>
  listTemplates(): Promise<TemplateInfo[]>
  readTemplate(path: string): Promise<string>
  renderTemplate(path: string, context?: TemplateContext): Promise<string>
  render(content: string, context?: TemplateContext): string
}

interface TemplatesData {
  folder: string
}

export class TemplatesPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","vault.write"],
    vaultPaths: ['**'],

    id: 'templates',
    name: '模板',
    description: '读取并渲染 Vault 中的 Markdown 模板，供其他插件调用。',
  }

  private folder = DEFAULT_TEMPLATE_FOLDER

  async onload(): Promise<void> {
    const data = await this.loadData<TemplatesData>()
    if (data && typeof data.folder === 'string') {
      this.folder = normalizeFolder(data.folder)
    }

    this.registerApi<TemplatesApi>({
      getTemplateFolder: () => this.folder,
      setTemplateFolder: (folder) => this.setTemplateFolder(folder),
      listTemplates: () => this.listTemplates(),
      readTemplate: (path) => this.readTemplate(path),
      renderTemplate: async (path, context) =>
        renderTemplate(
          await this.readTemplate(path),
          this.withDefaults(context),
        ),
      render: (content, context) =>
        renderTemplate(content, this.withDefaults(context)),
    })
    this.addSettingTab(new TemplatesSettingTab(this.app, this))
  }

  getTemplateFolder(): string {
    return this.folder
  }

  async setTemplateFolder(folder: string): Promise<void> {
    this.folder = normalizeFolder(folder)
    await this.saveData({ folder: this.folder } satisfies TemplatesData)
  }

  async listTemplates(): Promise<TemplateInfo[]> {
    const vault = this.requireVault()
    const stat = await vault.stat(this.folder)
    if (!stat) return []
    if (stat.kind !== 'folder')
      throw new Error(`模板路径不是文件夹: "${this.folder}"`)

    const paths = await listMarkdownFiles(vault, this.folder)
    return paths.map((fullPath) => {
      const path = relativeToFolder(fullPath, this.folder)
      return { path, name: basename(path).replace(/\.md$/i, '') }
    })
  }

  async readTemplate(path: string): Promise<string> {
    const relative = normalizeRelativePath(path)
    return this.requireVault().read(joinPath(this.folder, relative))
  }

  private withDefaults(context: TemplateContext = {}): TemplateContext {
    const state = this.app.workspace.activeLeaf?.getViewData()
    const path =
      state && typeof state === 'object'
        ? (state as { path?: unknown }).path
        : null
    const title =
      typeof path === 'string' ? basename(path).replace(/\.md$/i, '') : ''
    return { title, date: new Date(), ...context }
  }

  private requireVault(): Vault {
    const vault = this.app.vault
    if (!vault) throw new Error('尚未打开文件夹')
    return vault
  }
}

class TemplatesSettingTab extends PluginSettingTab {
  private readonly templates: TemplatesPlugin

  constructor(app: TemplatesPlugin['app'], plugin: TemplatesPlugin) {
    super(app, plugin)
    this.templates = plugin
  }

  display(): void {
    this.containerEl.replaceChildren()
    new Setting(this.containerEl)
      .setName('模板文件夹位置')
      .setDesc('相对于 Vault 根目录，例如 Templates。')
      .addPathInput((pathInput) =>
        pathInput
          .setVault(this.app.vault)
          .setPathKind('folder')
          .setPlaceholder(DEFAULT_TEMPLATE_FOLDER)
          .setValue(this.templates.getTemplateFolder())
          .onChange((folder) => this.templates.setTemplateFolder(folder)),
      )
  }
}

export function renderTemplate(
  content: string,
  context: TemplateContext = {},
): string {
  const date = context.date ?? new Date()
  const title = context.title ?? ''
  const variables = context.variables ?? {}
  return content.replace(
    /{{\s*([\w-]+)(?::([^}]+))?\s*}}/g,
    (match, key, format) => {
      if (key === 'title') return title
      if (key === 'date')
        return formatDate(date, format?.trim() || 'YYYY-MM-DD')
      if (key === 'time') return formatDate(date, format?.trim() || 'HH:mm')
      return Object.hasOwn(variables, key) ? variables[key] : match
    },
  )
}

function formatDate(date: Date, format: string): string {
  const values: Record<string, string> = {
    YYYY: String(date.getFullYear()).padStart(4, '0'),
    MM: String(date.getMonth() + 1).padStart(2, '0'),
    DD: String(date.getDate()).padStart(2, '0'),
    HH: String(date.getHours()).padStart(2, '0'),
    mm: String(date.getMinutes()).padStart(2, '0'),
    ss: String(date.getSeconds()).padStart(2, '0'),
  }
  return format.replace(/YYYY|MM|DD|HH|mm|ss/g, (token) => values[token])
}

async function listMarkdownFiles(
  vault: Vault,
  folder: string,
): Promise<string[]> {
  const result: string[] = []
  for (const entry of await vault.list(folder)) {
    if (entry.name.startsWith('.')) continue
    if (entry.kind === 'folder')
      result.push(...(await listMarkdownFiles(vault, entry.path)))
    else if (/\.md$/i.test(entry.name)) result.push(entry.path)
  }
  return result.sort((left, right) => left.localeCompare(right))
}

function normalizeFolder(folder: string): string {
  const normalized = folder.trim().replace(/^\/+|\/+$/g, '')
  if (normalized.split('/').some((part) => part === '.' || part === '..'))
    throw new Error('模板文件夹不能包含 . 或 ..')
  return normalized || DEFAULT_TEMPLATE_FOLDER
}

function normalizeRelativePath(path: string): string {
  const normalized = path.trim().replace(/^\/+/, '')
  if (
    !normalized ||
    normalized.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error(`无效的模板路径: "${path}"`)
  return normalized
}

function relativeToFolder(path: string, folder: string): string {
  return folder === '' ? path : path.slice(folder.length + 1)
}
