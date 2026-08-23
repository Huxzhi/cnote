import { basename } from '../vault/adapters/VaultAdapter.ts'

/** 从文件名前缀提取合法日期，支持 YYYY-MM-DD 和 YYYYMMDD。 */
export function dateFromFilePrefix(path: string): string | null {
  const name = basename(path)
  const match = /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{4})(\d{2})(\d{2}))/.exec(name)
  if (!match) return null
  const year = Number(match[1] ?? match[4])
  const month = Number(match[2] ?? match[5])
  const day = Number(match[3] ?? match[6])
  const date = new Date(year, month - 1, day)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
