import { basename } from '../vault/adapters/VaultAdapter.ts'

/** 校验并规范化 YYYY-MM-DD 日期值。 */
export function normalizeDateKey(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return null
  return dateFromParts(match[1], match[2], match[3])
}

/** 从文件名前缀提取合法日期，支持 YYYY-MM-DD 和 YYYYMMDD。 */
export function dateFromFilePrefix(path: string): string | null {
  const name = basename(path)
  const match = /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{4})(\d{2})(\d{2}))/.exec(name)
  if (!match) return null
  return dateFromParts(
    match[1] ?? match[4],
    match[2] ?? match[5],
    match[3] ?? match[6],
  )
}

function dateFromParts(
  yearText: string,
  monthText: string,
  dayText: string,
): string | null {
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const date = new Date(year, month - 1, day)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
