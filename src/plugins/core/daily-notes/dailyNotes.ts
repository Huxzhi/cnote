import { NotebookPen } from 'lucide'
import { Notice } from '../../../components/Notice.ts'
import { PluginSettingTab, Setting } from '../../../settings/index.ts'
import {
  basename,
  dirname,
  joinPath,
  splitPath,
} from '../../../vault/adapters/VaultAdapter.ts'
import type { Vault } from '../../../vault/vault.ts'
import { Plugin } from '../../plugins.ts'
import type { TemplatesApi } from '../templates/templates.ts'

const DEFAULT_DAILY_FOLDER = 'Daily Notes'
const DEFAULT_DATE_FORMAT = 'YYYY/YYYY-MM-DD'

export interface DailyNotesApi {
  getDailyNotePath(date: string | Date): string
  findDailyNote(date: string | Date): Promise<string | null>
  createDailyNote(date: string | Date): Promise<string>
  openDailyNote(date: string | Date): Promise<void>
}

interface DailyNotesData {
  folder: string
  dateFormat: string
  template: string
}

export class DailyNotesPlugin extends Plugin {
  static manifest = {
    version: '1.0.0', apiVersion: 1, execution: 'host',
    permissions: ["metadata.read","vault.read","ui.views","ui.commands","vault.write"],
    vaultPaths: ['**'],

    id: 'daily-notes',
    name: '日记',
    description: '按日期创建和打开日记，并可使用模板初始化内容。',
  }

  private folder = DEFAULT_DAILY_FOLDER
  private dateFormat = DEFAULT_DATE_FORMAT
  private template = ''

  async onload(): Promise<void> {
    const data = await this.loadData<Partial<DailyNotesData>>()
    if (data) {
      if (typeof data.folder === 'string')
        this.folder = normalizeFolder(data.folder)
      if (typeof data.dateFormat === 'string')
        this.dateFormat = normalizeDateFormat(data.dateFormat)
      if (typeof data.template === 'string')
        this.template = normalizeTemplatePath(data.template)
    }

    this.registerApi<DailyNotesApi>({
      getDailyNotePath: (date) => this.getDailyNotePath(date),
      findDailyNote: (date) => this.findDailyNote(date),
      createDailyNote: (date) => this.createDailyNote(date),
      openDailyNote: (date) => this.openDailyNote(date),
    })
    this.addSettingTab(new DailyNotesSettingTab(this.app, this))
    this.addCommand({
      id: 'open-today',
      name: '打开今天的日记',
      callback: () => this.openWithNotice(new Date()),
    })
    this.addRibbonIcon({
      id: 'daily-notes',
      title: '打开今天的日记',
      icon: NotebookPen,
      onClick: () => this.openWithNotice(new Date()),
    })
  }

  getDailyNotePath(date: string | Date): string {
    const parsed = parseDate(date)
    const filename = `${formatDate(parsed, this.dateFormat)}.md`
    return joinPath(this.folder, filename)
  }

  async findDailyNote(date: string | Date): Promise<string | null> {
    const path = this.getDailyNotePath(date)
    const stat = await this.requireVault().stat(path)
    return stat?.kind === 'file' ? path : null
  }

  async createDailyNote(date: string | Date): Promise<string> {
    const parsed = parseDate(date)
    const path = this.getDailyNotePath(parsed)
    const existing = await this.findDailyNote(parsed)
    if (existing) return existing

    const vault = this.requireVault()
    await ensureFolder(vault, dirname(path))
    let content = ''
    if (this.template) {
      const templates = this.app.getPluginApi<TemplatesApi>('templates')
      if (!templates) throw new Error('模板核心插件尚未加载')
      content = await templates.renderTemplate(this.template, {
        title: basename(path).replace(/\.md$/i, ''),
        date: parsed,
      })
    }
    await vault.write(path, content)
    return path
  }

  async openDailyNote(date: string | Date): Promise<void> {
    this.app.workspace.openFile(await this.createDailyNote(date))
  }

  getSettings(): Readonly<DailyNotesData> {
    return {
      folder: this.folder,
      dateFormat: this.dateFormat,
      template: this.template,
    }
  }

  async updateSettings(patch: Partial<DailyNotesData>): Promise<void> {
    if (patch.folder !== undefined) this.folder = normalizeFolder(patch.folder)
    if (patch.dateFormat !== undefined)
      this.dateFormat = normalizeDateFormat(patch.dateFormat)
    if (patch.template !== undefined)
      this.template = normalizeTemplatePath(patch.template)
    await this.saveData(this.getSettings())
  }

  private async openWithNotice(date: string | Date): Promise<void> {
    try {
      await this.openDailyNote(date)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      new Notice(`打开日记失败：${detail}`)
    }
  }

  private requireVault(): Vault {
    const vault = this.app.vault
    if (!vault) throw new Error('尚未打开文件夹')
    return vault
  }
}

class DailyNotesSettingTab extends PluginSettingTab {
  private readonly dailyNotes: DailyNotesPlugin

  constructor(app: DailyNotesPlugin['app'], plugin: DailyNotesPlugin) {
    super(app, plugin)
    this.dailyNotes = plugin
  }

  display(): void {
    this.containerEl.replaceChildren()
    const settings = this.dailyNotes.getSettings()
    new Setting(this.containerEl)
      .setName('日记文件夹位置')
      .setDesc('相对于 Vault 根目录。')
      .addPathInput((pathInput) =>
        pathInput
          .setVault(this.app.vault)
          .setPathKind('folder')
          .setPlaceholder(DEFAULT_DAILY_FOLDER)
          .setValue(settings.folder)
          .onChange((folder) => this.dailyNotes.updateSettings({ folder })),
      )
    new Setting(this.containerEl)
      .setName('日期格式')
      .setDesc('支持 YYYY、MM、DD 和子目录，例如 YYYY/YYYY-MM-DD。')
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_DATE_FORMAT)
          .setValue(settings.dateFormat)
          .onChange((dateFormat) =>
            this.dailyNotes.updateSettings({ dateFormat }),
          ),
      )
    new Setting(this.containerEl)
      .setName('日记模板')
      .setDesc('从模板插件提供的模板文件中选择；不使用模板则创建空白日记。')
      .addDropdown((dropdown) => {
        dropdown.addOption('', '不使用模板').setValue('')
        const templates = this.app.getPluginApi<TemplatesApi>('templates')
        if (!templates) {
          if (settings.template) {
            dropdown
              .addOption(settings.template, `${settings.template}（不可用）`)
              .setValue(settings.template)
          }
          dropdown.setDisabled(true)
          return
        }
        void templates
          .listTemplates()
          .then((files) => {
            for (const file of files) dropdown.addOption(file.path, file.path)
            if (
              settings.template &&
              !files.some((file) => file.path === settings.template)
            ) {
              dropdown.addOption(
                settings.template,
                `${settings.template}（文件不存在）`,
              )
            }
            dropdown.setValue(settings.template)
          })
          .catch(() => {
            if (settings.template) {
              dropdown
                .addOption(
                  settings.template,
                  `${settings.template}（读取失败）`,
                )
                .setValue(settings.template)
            }
            dropdown.setDisabled(true)
          })
        dropdown.onChange((template) =>
          this.dailyNotes.updateSettings({ template }),
        )
      })
  }
}

async function ensureFolder(vault: Vault, folder: string): Promise<void> {
  let current = ''
  for (const part of splitPath(folder)) {
    current = joinPath(current, part)
    const stat = await vault.stat(current)
    if (!stat) await vault.mkdir(current)
    else if (stat.kind !== 'folder')
      throw new Error(`路径不是文件夹: "${current}"`)
  }
}

function parseDate(value: string | Date): Date {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('无效日期')
    return new Date(value.getFullYear(), value.getMonth(), value.getDate())
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new Error(`无效日期: "${value}"`)
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  )
  if (
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3])
  )
    throw new Error(`无效日期: "${value}"`)
  return date
}

function formatDate(date: Date, format: string): string {
  const values: Record<string, string> = {
    YYYY: String(date.getFullYear()).padStart(4, '0'),
    MM: String(date.getMonth() + 1).padStart(2, '0'),
    DD: String(date.getDate()).padStart(2, '0'),
  }
  return format.replace(/YYYY|MM|DD/g, (token) => values[token])
}

function normalizeFolder(folder: string): string {
  const normalized = folder.trim().replace(/^\/+|\/+$/g, '')
  if (!normalized || normalized.split('/').some(isUnsafePart))
    throw new Error('日记文件夹路径无效')
  return normalized
}

function normalizeDateFormat(format: string): string {
  const normalized = format.trim().replace(/^\/+|\/+$/g, '')
  if (
    !normalized ||
    !/YYYY|MM|DD/.test(normalized) ||
    /[\\:*?"<>|]/.test(normalized) ||
    normalized.split('/').some(isUnsafePart)
  )
    throw new Error('日期格式无效')
  return normalized
}

function normalizeTemplatePath(path: string): string {
  const normalized = path.trim().replace(/^\/+/, '')
  if (!normalized) return ''
  if (normalized.split('/').some(isUnsafePart))
    throw new Error('日记模板路径无效')
  return normalized
}

function isUnsafePart(part: string): boolean {
  return !part || part === '.' || part === '..'
}
