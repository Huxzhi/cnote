/**
 * cnote source: the shell's read-only data face over cnote-index.
 *
 * The workspace UI consumes this service for the file tree, status and tags;
 * the shell itself no longer renders the tree. File content still flows through
 * cnoteWorkspace's tabs and the same-origin API.
 */
// @ts-nocheck
import { api } from './api.ts'

export class CnoteSource {
  constructor() {
    this.state = {
      revision: 0,
      loading: true,
      loaded: false,
      status: null,
      files: [],
      tags: [],
      error: null,
    }
    this.listeners = new Set()
    this.loadingPromise = null
    this.openConfig = null
  }

  getSnapshot = () => this.state

  subscribe = (listener) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit() {
    for (const listener of [...this.listeners]) listener()
  }

  touch(patch) {
    this.state = { ...this.state, ...patch, revision: this.state.revision + 1 }
    this.emit()
  }

  setOpenConfig(callback) {
    this.openConfig = typeof callback === 'function' ? callback : null
  }

  dispose() {
    this.listeners.clear()
    this.loadingPromise = null
  }

  async ensureLoaded() {
    if (this.state.loaded) return this.state
    return this.refresh()
  }

  async refresh() {
    if (this.loadingPromise) return this.loadingPromise
    this.touch({ loading: true, error: null })
    this.loadingPromise = (async () => {
      try {
        const value = await api('tree')
        this.touch({
          loading: false,
          loaded: true,
          status: value.status,
          files: value.files,
          tags: value.tags,
          error: null,
        })
        return this.state
      } catch (cause) {
        this.touch({
          loading: false,
          error: cause instanceof Error ? cause.message : String(cause),
        })
        return this.state
      } finally {
        this.loadingPromise = null
      }
    })()
    return this.loadingPromise
  }

  async createNote(path, content) {
    await api('write', { path, content, create: true })
    await this.refresh()
  }

  resolve(target, from, kind) {
    return api('resolve', { target, from, kind })
  }
}

export function createCnoteSource() {
  return new CnoteSource()
}
