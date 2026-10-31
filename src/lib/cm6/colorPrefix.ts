const colors = {
  '🔴': 'red', '🟠': 'orange', '🟡': 'yellow',
  '🟢': 'green', '🔵': 'blue', '🟣': 'purple',
} as const

/** A leading color emoji, measured in UTF-16 offsets for CM6/Lezer. */
export function readColorPrefix(content: string): { color: typeof colors[keyof typeof colors]; length: number } | null {
  const emoji = content.slice(0, 2)
  if (!Object.hasOwn(colors, emoji)) return null
  return { color: colors[emoji as keyof typeof colors], length: content[2] === '\uFE0F' ? 3 : 2 }
}
