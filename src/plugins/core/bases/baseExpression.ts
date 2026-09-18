export type Expression =
  | { kind: 'literal'; value: unknown }
  | { kind: 'name'; name: string }
  | { kind: 'member'; target: Expression; key: Expression }
  | { kind: 'call'; target: Expression; args: Expression[] }
  | { kind: 'unary'; op: string; value: Expression }
  | { kind: 'binary'; op: string; left: Expression; right: Expression }

const compiled = new Map<string, Expression>()
const precedence: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '>': 4, '<': 4, '>=': 4, '<=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 }
const methods = new Set(['hasTag', 'inFolder', 'hasLink', 'contains', 'containsAny', 'startsWith', 'endsWith', 'isEmpty', 'date', 'toString', 'lower', 'upper'])
const globals = new Set(['now', 'today', 'date', 'list', 'if'])
const fileFields = new Set(['name', 'path', 'ext', 'folder', 'mtime', 'size', 'tags', 'links', 'backlinks', ...methods])

/** Parse once, with explicit errors rather than treating malformed syntax as a missing property. */
export function compileBaseExpression(source: string): Expression {
  const cached = compiled.get(source)
  if (cached) return cached
  const tokens: { text: string; value?: unknown; type: string; pos: number }[] = []
  const pattern = /\s+|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[\p{L}_$][\p{L}\p{N}_$]*|==|!=|>=|<=|&&|\|\||[.()[\],!+*/%<>-]/uy
  let offset = 0
  while (offset < source.length) {
    pattern.lastIndex = offset
    const match = pattern.exec(source)
    if (!match) throw new Error(`表达式第 ${offset + 1} 列：无法识别 ${source[offset]}`)
    const text = match[0]
    const pos = offset
    offset = pattern.lastIndex
    if (/^\s+$/.test(text)) continue
    if (text[0] === '"' || text[0] === "'") {
      let value = ''
      for (let i = 1; i < text.length - 1; i++) {
        if (text[i] !== '\\') { value += text[i]; continue }
        const escaped = text[++i]
        const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '"': '"', "'": "'", '\\': '\\', '/': '/' }
        if (escaped === 'u' && /^[0-9a-f]{4}$/i.test(text.slice(i + 1, i + 5))) {
          value += String.fromCharCode(parseInt(text.slice(i + 1, i + 5), 16)); i += 4
        } else if (escaped in escapes) value += escapes[escaped]
        else throw new Error(`表达式第 ${pos + i + 1} 列：无效转义`)
      }
      tokens.push({ text, pos, type: 'literal', value })
    } else if (/^(?:\d|\.\d)/.test(text)) tokens.push({ text, pos, type: 'literal', value: Number(text) })
    else if (['true', 'false', 'null'].includes(text)) tokens.push({ text, pos, type: 'literal', value: text === 'null' ? null : text === 'true' })
    else tokens.push({ text, pos, type: /^[\p{L}_$]/u.test(text) ? 'name' : 'symbol' })
  }
  let cursor = 0
  const fail = (message: string): never => { throw new Error(`表达式第 ${(tokens[cursor]?.pos ?? source.length) + 1} 列：${message}`) }
  const expect = (text: string) => { if (tokens[cursor]?.text !== text) fail(`需要 ${text}`); cursor++ }
  function expression(min = 0): Expression {
    const token = tokens[cursor++]
    if (!token) return fail('缺少表达式')
    let left: Expression
    if (token.type === 'literal') left = { kind: 'literal', value: token.value }
    else if (token.type === 'name') left = { kind: 'name', name: token.text }
    else if (['!', '-', '+'].includes(token.text)) left = { kind: 'unary', op: token.text, value: expression(7) }
    else if (token.text === '(') { left = expression(); expect(')') }
    else return fail(`不支持 ${token.text}`)
    for (;;) {
      const next = tokens[cursor]?.text
      if (next === '.') {
        cursor++
        const key = tokens[cursor++]
        if (key?.type !== 'name') return fail('需要属性名')
        left = { kind: 'member', target: left, key: { kind: 'literal', value: key.text } }
      } else if (next === '[') {
        cursor++; const key = expression(); expect(']')
        left = { kind: 'member', target: left, key }
      } else if (next === '(') {
        cursor++
        const args: Expression[] = []
        if (tokens[cursor]?.text !== ')') {
          do { args.push(expression()); if (tokens[cursor]?.text !== ',') break; cursor++ } while (true)
        }
        expect(')'); left = { kind: 'call', target: left, args }
      } else {
        const level = precedence[next]
        if (level === undefined || level < min) break
        cursor++
        left = { kind: 'binary', op: next, left, right: expression(level + 1) }
      }
    }
    return left
  }
  const result = expression()
  if (cursor !== tokens.length) fail(`多余内容 ${tokens[cursor].text}`)
  validate(result)
  if (compiled.size >= 512) compiled.delete(compiled.keys().next().value!)
  compiled.set(source, result)
  return result
}

function validate(node: Expression): void {
  if (node.kind === 'call') {
    if (node.target.kind === 'name') {
      if (!globals.has(node.target.name)) throw new Error(`暂不支持 Base 函数：${node.target.name}`)
    } else if (node.target.kind === 'member' && node.target.key.kind === 'literal') {
      if (!methods.has(String(node.target.key.value))) throw new Error(`暂不支持 Base 函数：${node.target.key.value}`)
    } else throw new Error('不支持动态函数调用')
    validate(node.target); node.args.forEach(validate)
  } else if (node.kind === 'member') {
    const target = node.target
    const isFile = (target.kind === 'name' && target.name === 'file') ||
      (target.kind === 'member' && target.target.kind === 'name' && target.target.name === 'this' && target.key.kind === 'literal' && target.key.value === 'file')
    if (isFile && node.key.kind === 'literal' && !fileFields.has(String(node.key.value)))
      throw new Error(`不支持的文件属性：file.${node.key.value}；笔记属性请使用 note.${node.key.value}`)
    validate(node.target); validate(node.key)
  } else if (node.kind === 'binary') { validate(node.left); validate(node.right) }
  else if (node.kind === 'unary') validate(node.value)
}
