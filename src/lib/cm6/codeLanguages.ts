import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

// 常用语言排在前面，确保常见别名优先匹配；LanguageDescription 本身很轻，
// 对应解析器只会在 fenced code block 实际使用该语言时由 load() 动态导入。
const COMMON_LANGUAGE_NAMES = new Set([
  'C',
  'C++',
  'C#',
  'Java',
  'Python',
  'JavaScript',
  'TypeScript',
  'JSX',
  'TSX',
  'Go',
  'Rust',
  'SQL',
  'HTML',
  'CSS',
  'SCSS',
  'JSON',
  'YAML',
  'XML',
  'Shell',
  'PHP',
  'Ruby',
  'Kotlin',
  'Swift',
  'Dart',
  'Markdown',
  'Dockerfile',
  'TOML',
  'PowerShell',
  'diff',
])

// 补充 Markdown 围栏代码块中常见但 @codemirror/language-data 未列入 alias 的简写。
// 不直接按扩展名回退匹配，避免 text/txt 等纯文本标识误命中 LaTeX 等语言。
const CODE_LANGUAGE_ALIASES: Record<string, string> = {
  py: 'Python',
  py3: 'Python',
  python3: 'Python',
  rs: 'Rust',
  kt: 'Kotlin',
  kts: 'Kotlin',
  golang: 'Go',
  cc: 'C++',
  cxx: 'C++',
  hpp: 'C++',
  hxx: 'C++',
  hh: 'C++',
  'h++': 'C++',
  h: 'C',
  ino: 'C',
  ps1: 'PowerShell',
  pwsh: 'PowerShell',
  md: 'Markdown',
  mkd: 'Markdown',
  docker: 'Dockerfile',
  proto: 'ProtoBuf',
  patch: 'diff',
  htm: 'HTML',
  svg: 'XML',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  jsonc: 'JSON',
  ksh: 'Shell',
  shellscript: 'Shell',
  pl: 'Perl',
  hs: 'Haskell',
  clj: 'Clojure',
  cljs: 'ClojureScript',
  erl: 'Erlang',
  jl: 'Julia',
  gradle: 'Groovy',
  wat: 'WebAssembly',
  wasm: 'WebAssembly',
  postgres: 'PostgreSQL',
  pgsql: 'PostgreSQL',
  mssql: 'MS SQL',
  tsql: 'MS SQL',
  mariadb: 'MariaDB SQL',
  vb: 'VB.NET',
  fs: 'F#',
  ml: 'OCaml',
  conf: 'Properties files',
  env: 'Properties files',
  dotenv: 'Properties files',
}

const commonLanguages = languages.filter((language) =>
  COMMON_LANGUAGE_NAMES.has(language.name))

export const codeLanguages = [
  ...commonLanguages,
  ...languages.filter((language) => !COMMON_LANGUAGE_NAMES.has(language.name)),
]

const languagesByName = new Map(
  codeLanguages.map((language) => [language.name, language]),
)

function lookupCodeLanguage(name: string): LanguageDescription | null {
  if (!name) return null
  // 禁用模糊匹配，避免未知标识（例如随意的代码块标签）误命中某门语言。
  const direct = LanguageDescription.matchLanguageName(codeLanguages, name, false)
  if (direct) return direct
  const aliased = CODE_LANGUAGE_ALIASES[name.toLowerCase()]
  return aliased ? (languagesByName.get(aliased) ?? null) : null
}

/** fenced code info 匹配；未知语言返回 null，由 Markdown 回退为普通代码。 */
export function matchCodeLanguage(info: string): LanguageDescription | null {
  const token = /^\S*/.exec(info.trim())?.[0] ?? ''
  if (!token) return null
  const matched = lookupCodeLanguage(token)
  if (matched) return matched
  const base = token.replace(/[{,:].*$/, '')
  return base !== token ? lookupCodeLanguage(base) : null
}
