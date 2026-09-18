import { parseMarkdown } from './cm6/parseMetadataMarkdown.ts'
import { completionLineEdit, todayISO } from './cm6/listsField.ts'

interface TaskStatusTarget {
  line: number
  status: string | null
  text: string
  sourceText?: string
}

export const TASK_STATUSES = [
  { marker: ' ', label: '待办 [ ]' },
  { marker: '/', label: '进行中 [/]' },
  { marker: 'x', label: '完成 [x]' },
  { marker: '-', label: '取消 [-]' },
  { marker: '>', label: '延迟 [>]' },
  { marker: '<', label: '已迁移 [<]' },
] as const

export function changeTaskStatus(source: string, task: TaskStatusTarget, marker: string, today = todayISO()): string {
  if (!TASK_STATUSES.some(status => status.marker === marker)) throw new Error('不支持的任务状态')
  const current = parseMarkdown(source).lists.find(item => item.line === task.line && item.kind === 'task')
  if (!current || current.status !== task.status || (current.visual || current.text) !== task.text ||
    (task.sourceText !== undefined && current.text !== task.sourceText))
    throw new Error('任务位置或内容已变化，请刷新任务列表后重试')
  const lines = source.split('\n')
  const original = lines[task.line]
  const ending = original.endsWith('\r') ? '\r' : ''
  let line = ending ? original.slice(0, -1) : original
  // The parser above verifies this is an actual task, not a code block or plain text.
  const match = /^(\s*(?:>\s*)*(?:[-+*]|\d+[.)])\s+\[)(.)(\])/.exec(line)
  if (!match || match[2] !== task.status) throw new Error('无法定位任务状态标记')
  const position = match[1].length
  line = line.slice(0, position) + marker + line.slice(position + 1)
  const edit = completionLineEdit(line, marker === 'x', today)
  if (edit.remove) line = line.slice(0, edit.remove.from) + line.slice(edit.remove.to)
  if (edit.append) line += edit.append
  lines[task.line] = line + ending
  return lines.join('\n')
}

export function isOpenTask(task: { checked: boolean; status: string | null }): boolean {
  return !task.checked && task.status !== '-' && task.status !== '<'
}
