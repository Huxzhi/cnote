import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

// 常用语言排在前面，确保常见别名优先匹配；LanguageDescription 本身很轻，
// 对应解析器只会在 fenced code block 实际使用该语言时由 load() 动态导入。
const COMMON_LANGUAGE_NAMES = new Set([
  'JavaScript',
  'TypeScript',
  'JSON',
  'CSS',
  'HTML',
  'SQL',
  'Python',
  'Shell',
])

const commonLanguages = languages.filter((language) =>
  COMMON_LANGUAGE_NAMES.has(language.name))

export const codeLanguages = [
  ...commonLanguages,
  ...languages.filter((language) => !COMMON_LANGUAGE_NAMES.has(language.name)),
]

/** fenced code info 匹配；未知语言返回 null，由 Markdown 回退为普通代码。 */
export function matchCodeLanguage(info: string): LanguageDescription | null {
  const name = /^\S*/.exec(info.trim())?.[0] ?? ''
  if (!name) return null
  // 禁用模糊匹配，避免未知标识（例如随意的代码块标签）误命中某门语言。
  return LanguageDescription.matchLanguageName(codeLanguages, name, false)
}
