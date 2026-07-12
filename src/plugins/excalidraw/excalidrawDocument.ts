import LZString from 'lz-string'

export interface ExcalidrawDocument {
  sceneJson: string
  serialize(sceneJson: string): string
}

const DRAWING_BLOCK = /```(compressed-json|json)[ \t]*\r?\n([\s\S]*?)\r?\n```/

/** 读取标准 .excalidraw JSON 或 Obsidian .excalidraw.md 容器。 */
export function parseExcalidrawDocument(
  content: string,
  path: string,
): ExcalidrawDocument {
  if (!path.toLowerCase().endsWith('.excalidraw.md')) {
    return { sceneJson: content, serialize: (sceneJson) => sceneJson }
  }

  const match = DRAWING_BLOCK.exec(content)
  if (!match) throw new Error('找不到 Excalidraw Data 代码块')
  const [block, kind, payload] = match
  const sceneJson = kind === 'compressed-json'
    ? decompressCompressedJson(payload)
    : payload.trim()

  return {
    sceneJson,
    serialize(nextSceneJson: string): string {
      const nextPayload = kind === 'compressed-json'
        ? compressJson(nextSceneJson, detectChunkSize(payload))
        : formatJson(nextSceneJson)
      const nextBlock = `\`\`\`${kind}\n${nextPayload}\n\`\`\``
      return content.replace(block, nextBlock)
    },
  }
}

function decompressCompressedJson(payload: string): string {
  const encoded = payload.replace(/\s/g, '')
  const result = LZString.decompressFromBase64(encoded)
  if (!result) throw new Error('无法解压 compressed-json 数据')
  return result
}

function compressJson(sceneJson: string, chunkSize: number): string {
  const encoded = LZString.compressToBase64(sceneJson)
  const chunks: string[] = []
  for (let index = 0; index < encoded.length; index += chunkSize) {
    chunks.push(encoded.slice(index, index + chunkSize))
  }
  return chunks.join('\n\n')
}

function detectChunkSize(payload: string): number {
  const firstLine = payload.split(/\r?\n/).find((line) => line.trim() !== '')?.trim()
  return firstLine && firstLine.length >= 32 ? firstLine.length : 256
}

function formatJson(sceneJson: string): string {
  return JSON.stringify(JSON.parse(sceneJson), null, 2)
}
