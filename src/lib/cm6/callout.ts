export function parseCalloutHeader(line: string) {
  const match = /^ {0,3}>\s*\[!([\w-]+)\]([+-])?(?:[ \t]+(.*))?$/.exec(line)
  if (!match) return null
  const type = match[1].toLowerCase()
  return { type, fold: match[2] ?? '', title: match[3]?.trim() || type.charAt(0).toUpperCase() + type.slice(1) }
}

export function wrapCallout(text: string): string {
  return '> [!note]\n' + (text || '内容').split('\n').map(line => `> ${line}`).join('\n')
}
