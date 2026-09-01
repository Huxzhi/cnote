import type { StoredContentMetadata } from './metadataCacheData.ts'
import {
  createMetadataContentParser,
  type MetadataContentParser,
} from './metadataParser.ts'

export interface MetadataWorkerRequest {
  id: number
  content: string
  contentHash: string
}

export type MetadataWorkerResponse =
  | { id: number; metadata: StoredContentMetadata }
  | { id: number; error: string }

interface PendingParse {
  content: string
  contentHash: string
  resolve: (metadata: StoredContentMetadata | null) => void
}

/**
 * Lazily owns one module Worker. Unsupported or failed Worker environments
 * transparently fall back to the same pure parser on the main thread.
 */
export class MetadataWorker {
  private readonly fallback: MetadataContentParser =
    createMetadataContentParser()
  private readonly pending = new Map<number, PendingParse>()
  private worker: Worker | null = null
  private nextRequestId = 1
  private unavailable = false
  private disposed = false

  parse(
    content: string,
    contentHash: string,
  ): Promise<StoredContentMetadata | null> {
    if (this.disposed) return Promise.resolve(null)
    const worker = this.getWorker()
    if (!worker)
      return Promise.resolve(this.fallback.parse(content, contentHash))

    const id = this.nextRequestId++
    return new Promise((resolve) => {
      this.pending.set(id, { content, contentHash, resolve })
      worker.postMessage({ id, content, contentHash } satisfies MetadataWorkerRequest)
    })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.worker?.terminate()
    this.worker = null
    for (const request of this.pending.values()) request.resolve(null)
    this.pending.clear()
  }

  private getWorker(): Worker | null {
    if (this.worker || this.unavailable || typeof Worker === 'undefined')
      return this.worker
    try {
      const worker = new Worker(
        new URL('./metadata.worker.ts', import.meta.url),
        { type: 'module', name: 'cnote-metadata' },
      )
      worker.onmessage = (event: MessageEvent<MetadataWorkerResponse>) => {
        this.handleMessage(event.data)
      }
      worker.onerror = () => this.fallbackPending()
      worker.onmessageerror = () => this.fallbackPending()
      this.worker = worker
      return worker
    } catch {
      this.unavailable = true
      return null
    }
  }

  private handleMessage(message: MetadataWorkerResponse): void {
    const request = this.pending.get(message.id)
    if (!request) return
    this.pending.delete(message.id)
    if ('metadata' in message) {
      request.resolve(message.metadata)
      return
    }
    request.resolve(this.fallback.parse(request.content, request.contentHash))
  }

  private fallbackPending(): void {
    const requests = [...this.pending.values()]
    this.pending.clear()
    this.worker?.terminate()
    this.worker = null
    this.unavailable = true
    for (const request of requests)
      request.resolve(this.fallback.parse(request.content, request.contentHash))
  }
}
