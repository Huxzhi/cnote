import { createMetadataContentParser } from './metadataParser.ts'
import type {
  MetadataWorkerRequest,
  MetadataWorkerResponse,
} from './metadataWorker.ts'

const parser = createMetadataContentParser()
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<MetadataWorkerRequest>) => void) | null
  postMessage(message: MetadataWorkerResponse): void
}

scope.onmessage = (event) => {
  const { id, content, contentHash } = event.data
  try {
    scope.postMessage({
      id,
      metadata: parser.parse(content, contentHash),
    })
  } catch (error) {
    scope.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
