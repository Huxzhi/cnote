export interface LinePrefixChange {
  from: number
  to: number
  insert: string
}

const BLOCK_PREFIX_RE = /^([ \t]*)(#{1,6}[ \t]+|>[ \t]+|[-+*][ \t]+(?:\[[^\]\r\n]\](?:[ \t]+|$))?|\d+[.)][ \t]+(?:\[[^\]\r\n]\](?:[ \t]+|$))?)/
const INDENT_RE = /^[ \t]*/

/** Replace only the Markdown block marker and leave leading indentation intact. */
export function linePrefixChange(text: string, prefix: string): LinePrefixChange {
  const match = text.match(BLOCK_PREFIX_RE)
  const indentLength = match?.[1].length ?? text.match(INDENT_RE)?.[0].length ?? 0
  const existing = match?.[2] ?? ''
  return {
    from: indentLength,
    to: indentLength + existing.length,
    insert: existing.trimEnd() === prefix.trimEnd() ? '' : prefix,
  }
}
