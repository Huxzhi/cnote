import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { highlightTree } from '@lezer/highlight'
import {
  codeLanguages,
  matchCodeLanguage,
} from '../src/lib/cm6/codeLanguages.ts'
import { editorMarkdownSyntaxExtension } from '../src/lib/cm6/parseMarkdown.ts'
import { darkHighlightStyle } from '../src/plugins/core/editor/cm6/cmTheme.ts'

test('common fenced code languages and aliases are recognized', () => {
  const cases: Record<string, string> = {
    c: 'C',
    C: 'C',
    h: 'C',
    cpp: 'C++',
    'c++': 'C++',
    cc: 'C++',
    cxx: 'C++',
    hpp: 'C++',
    csharp: 'C#',
    cs: 'C#',
    'c#': 'C#',
    java: 'Java',
    python: 'Python',
    py: 'Python',
    py3: 'Python',
    python3: 'Python',
    javascript: 'JavaScript',
    js: 'JavaScript',
    mjs: 'JavaScript',
    typescript: 'TypeScript',
    ts: 'TypeScript',
    jsx: 'JSX',
    tsx: 'TSX',
    go: 'Go',
    golang: 'Go',
    rust: 'Rust',
    rs: 'Rust',
    kotlin: 'Kotlin',
    kt: 'Kotlin',
    swift: 'Swift',
    php: 'PHP',
    ruby: 'Ruby',
    rb: 'Ruby',
    json: 'JSON',
    jsonc: 'JSON',
    yaml: 'YAML',
    yml: 'YAML',
    toml: 'TOML',
    css: 'CSS',
    scss: 'SCSS',
    html: 'HTML',
    htm: 'HTML',
    xml: 'XML',
    svg: 'XML',
    sql: 'SQL',
    bash: 'Shell',
    sh: 'Shell',
    zsh: 'Shell',
    shell: 'Shell',
    powershell: 'PowerShell',
    ps1: 'PowerShell',
    docker: 'Dockerfile',
    dockerfile: 'Dockerfile',
    md: 'Markdown',
    diff: 'diff',
    patch: 'diff',
    proto: 'ProtoBuf',
    ini: 'Properties files',
    env: 'Properties files',
  }
  for (const [info, expected] of Object.entries(cases)) {
    assert.equal(matchCodeLanguage(info)?.name, expected, `info="${info}"`)
  }
})

test('fence metadata suffixes resolve and unknown or plain text identifiers fall back', () => {
  assert.equal(matchCodeLanguage('go title=example')?.name, 'Go')
  assert.equal(matchCodeLanguage('python{1-3}')?.name, 'Python')
  assert.equal(matchCodeLanguage('java:Main.java')?.name, 'Java')
  assert.equal(matchCodeLanguage('c,linenos')?.name, 'C')
  assert.equal(matchCodeLanguage('text'), null)
  assert.equal(matchCodeLanguage('plaintext'), null)
  assert.equal(matchCodeLanguage('base'), null)
  assert.equal(matchCodeLanguage('definitely-not-a-language'), null)
  assert.ok(codeLanguages.length > 30)
})

test('darkHighlightStyle produces distinct code token classes for C, Java, Python and others', async () => {
  const samples: Record<string, { code: string; expectedTokens: string[] }> = {
    c: {
      code: '#include <stdio.h>\nint main(void) {\n  // greet\n  printf("hi %d\\n", 42);\n  return 0;\n}',
      expectedTokens: ['int', 'main', '// greet', 'printf', '42', 'return'],
    },
    java: {
      code: 'public class Main {\n  public static void main(String[] args) {\n    // run\n    System.out.println("ok");\n  }\n}',
      expectedTokens: ['public', 'class', 'Main', 'String', '// run', '"ok"'],
    },
    py: {
      code: 'import os\ndef greet(name: str) -> bool:\n    # hi\n    print(f"Hello {name}")\n    return True',
      expectedTokens: ['import', 'def', 'greet', '# hi', 'return', 'True'],
    },
    go: {
      code: 'package main\nfunc main() {\n  msg := "hi"\n  println(msg)\n}',
      expectedTokens: ['package', 'func', 'main', '"hi"'],
    },
    rs: {
      code: 'pub fn add(a: i32, b: i32) -> i32 {\n  // sum\n  a + b\n}',
      expectedTokens: ['pub', 'fn', 'i32', '// sum'],
    },
    sql: {
      code: 'SELECT id, name FROM users WHERE active = TRUE AND age >= 18;',
      expectedTokens: ['SELECT', 'FROM', 'WHERE', 'TRUE', '18'],
    },
  }

  for (const [info, { code, expectedTokens }] of Object.entries(samples)) {
    const desc = matchCodeLanguage(info)
    assert.ok(desc, `expected language for ${info}`)
    await desc.load()

    const doc = `\`\`\`${info}\n${code}\n\`\`\``
    const state = EditorState.create({
      doc,
      extensions: [editorMarkdownSyntaxExtension],
    })
    const tree = ensureSyntaxTree(state, doc.length, 2000)
    assert.ok(tree, `expected syntax tree for ${info}`)

    const tokenClasses = new Map<string, string>()
    const distinctClasses = new Set<string>()
    highlightTree(tree, darkHighlightStyle, (from, to, classes) => {
      if (from <= info.length + 3 || to >= doc.length - 3) return
      const slice = doc.slice(from, to)
      tokenClasses.set(slice, classes)
      distinctClasses.add(classes)
    })

    for (const token of expectedTokens) {
      assert.ok(
        tokenClasses.has(token),
        `expected ${info} token ${JSON.stringify(token)} to be highlighted; got ${JSON.stringify([...tokenClasses.keys()])}`,
      )
    }
    assert.ok(
      distinctClasses.size >= 3,
      `expected multiple highlight styles in ${info}, got ${distinctClasses.size}`,
    )
  }
})
