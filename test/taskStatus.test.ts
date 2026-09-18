import test from 'node:test'
import assert from 'node:assert/strict'
import { parseMarkdown } from '../src/lib/cm6/parseMetadataMarkdown.ts'
import { collectTasks, filterTasks } from '../src/plugins/tasks/taskQuery.ts'
import { changeTaskStatus } from '../src/plugins/tasks/taskStatus.ts'
import { defaultTaskFilter, parseTaskPluginData } from '../src/plugins/tasks/taskData.ts'

function tasks(source: string) { return collectTasks([{path:'tasks.md',lists:parseMarkdown(source).lists}]) }

test('BuJo status editing preserves CRLF, nesting, fields and adjacent tasks', () => {
  const source = '# Tasks\r\n  - [ ] Plan [due::2026-10-01] #work\r\n  - [ ] Other\r\n'
  for (const marker of ['-', '>', '<', '/']) {
    assert.equal(changeTaskStatus(source, tasks(source)[0], marker), source.replace('[ ] Plan', `[${marker}] Plan`))
  }
  const done = changeTaskStatus(source, tasks(source)[0], 'x', '2026-09-18')
  assert.match(done, /\[completion::2026-09-18\]\r\n/)
  assert.equal(changeTaskStatus(done, tasks(done)[0], '-'), source.replace('[ ] Plan', '[-] Plan'))
})

test('stale task locations and fenced text are not changed', () => {
  const source = '- [ ] Plan\n'
  const task = tasks(source)[0]
  assert.throws(() => changeTaskStatus('\n' + source, task, '-'), /变化/)
  assert.throws(() => changeTaskStatus('- [ ] Different\n', task, '-'), /变化/)
  assert.throws(() => changeTaskStatus('```md\n- [ ] Plan\n```', {...task,line:1}, '-'), /变化/)
})

test('cancelled and migrated tasks leave open results; their filters persist', () => {
  const items = tasks('- [ ] Open\n- [-] Cancelled\n- [>] Deferred\n- [<] Migrated\n- [x] Done')
  assert.deepEqual(filterTasks(items, defaultTaskFilter('open')).map(task => task.text), ['Open','Deferred'])
  for (const [completion, text] of [['cancelled','Cancelled'],['deferred','Deferred'],['migrated','Migrated']] as const) {
    const filter = {...defaultTaskFilter(),completion}
    assert.equal(filterTasks(items, filter)[0].text, text)
    const data = parseTaskPluginData({version:1,activePresetId:'test',presets:[{id:'test',name:'Test',filter}]})
    assert.equal(data.presets[0].filter.completion, completion)
  }
})
