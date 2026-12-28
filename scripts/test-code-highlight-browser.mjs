// Usage: node scripts/test-code-highlight-browser.mjs <playwright-module> [chrome-executable]
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const { chromium } = await import(pathToFileURL(process.argv[2]).href)
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.vault-gate__input').fill('CodeHighlight')
  await page.locator('.vault-gate__create button').click()
  await page.locator('.file-tree__toolbar').waitFor()

  const embeddedNote = [
    '# Embedded Code',
    '',
    '```py',
    'def square(n: int) -> int:',
    '    # compute',
    '    return n * n',
    '```',
  ].join('\n')

  const mainNote = [
    '# 代码块高亮测试',
    '',
    '普通段落包含 **加粗**、*斜体* 和 `inline_code`。',
    '',
    '```c',
    '#include <stdio.h>',
    'int main(void) {',
    '  // C comment',
    '  printf("hello %d\\n", 42);',
    '  return 0;',
    '}',
    '```',
    '',
    '```java',
    'public class Main {',
    '  public static void main(String[] args) {',
    '    // Java comment',
    '    System.out.println("hello");',
    '  }',
    '}',
    '```',
    '',
    '```python',
    'import math',
    'def greet(name: str) -> bool:',
    '    # Python comment',
    '    print(f"Hello {name}")',
    '    return True',
    '```',
    '',
    '![[EmbeddedCode]]',
  ].join('\n')

  await page.evaluate(async ({ embeddedNote, mainNote }) => {
    const app = window.cnoteApp
    await app.vault.write('EmbeddedCode.md', embeddedNote)
    await app.vault.write('CodeDemo.md', mainNote)
    await app.metadataCache.whenSettled()
    await app.workspace.openFile('CodeDemo.md')
  }, { embeddedNote, mainNote })

  // Wait for async CodeMirror language modules (C, Java, Python) to load and highlight tokens.
  const waitForHighlightedTokens = async (rootSelector, tokens) => {
    await page.waitForFunction(({ rootSelector, tokens }) => {
      const root = document.querySelector(rootSelector)
      if (!root) return false
      const defaultColor = getComputedStyle(root).color
      const spans = Array.from(root.querySelectorAll('.cm-fenced-code-line span'))
      return tokens.every(token =>
        spans.some(span =>
          span.textContent?.trim() === token &&
          getComputedStyle(span).color !== defaultColor,
        ),
      )
    }, { rootSelector, tokens }, { timeout: 10000 })
  }

  const collectTokenColors = async (rootSelector, tokens) =>
    page.evaluate(({ rootSelector, tokens }) => {
      const root = document.querySelector(rootSelector)
      const spans = Array.from(root.querySelectorAll('.cm-fenced-code-line span'))
      const result = {}
      for (const token of tokens) {
        const match = spans.find(span => span.textContent?.trim() === token)
        result[token] = match ? getComputedStyle(match).color : null
      }
      return result
    }, { rootSelector, tokens })

  const editTokens = ['int', 'return', '// C comment', 'public', 'String', '"hello"', 'import', 'def', '# Python comment', 'True']
  await waitForHighlightedTokens('.cnote-main-editor', editTokens)
  const darkColors = await collectTokenColors('.cnote-main-editor', editTokens)
  assert.equal(new Set(Object.values(darkColors)).size >= 4, true, `expected distinct dark colors: ${JSON.stringify(darkColors)}`)
  assert.notEqual(darkColors['return'], darkColors['// C comment'])
  assert.notEqual(darkColors['int'], darkColors['"hello"'])
  assert.notEqual(darkColors['def'], darkColors['True'])

  // Embedded note with `py` alias should also highlight asynchronously.
  await waitForHighlightedTokens('.cm-embed', ['def', '# compute', 'return'])

  // Switch to light theme and verify code token colors update dynamically.
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.settings-content select').first().selectOption('light')
  await page.keyboard.press('Escape')

  const lightColors = await collectTokenColors('.cnote-main-editor', editTokens)
  assert.notEqual(lightColors['return'], darkColors['return'], 'keyword color should adapt to light theme')
  assert.notEqual(lightColors['"hello"'], darkColors['"hello"'], 'string color should adapt to light theme')
  assert.equal(new Set(Object.values(lightColors)).size >= 4, true, `expected distinct light colors: ${JSON.stringify(lightColors)}`)

  // Switch back to dark theme and verify read-only preview mode also highlights all code blocks.
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.settings-content select').first().selectOption('dark')
  await page.keyboard.press('Escape')

  await page.evaluate(async () => {
    await window.cnoteApp.workspace.activeLeaf.setPreview(true)
  })
  await page.locator('.cm-content[contenteditable="false"]').first().waitFor()
  await waitForHighlightedTokens('.markdown-editor', editTokens)
  const previewColors = await collectTokenColors('.markdown-editor', editTokens)
  assert.deepEqual(previewColors, darkColors)

  assert.deepEqual(errors, [])
  console.log('PASS: C, Java, Python (and py alias) syntax highlighting works in edit, preview, embed, and dark/light themes')
} finally {
  await browser?.close()
  await server.close()
}
