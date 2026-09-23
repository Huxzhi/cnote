/** Chromium swap files are implementation details, not Vault content. */
export function isSwapPath(path: string): boolean {
  return path.split('/').some((part) => part.toLowerCase().endsWith('.crswap'))
}

export async function writeFileContent(
  file: FileSystemFileHandle,
  content: string | Uint8Array,
): Promise<void> {
  const writable = await file.createWritable()
  try {
    await writable.write(
      typeof content === 'string' ? content : Uint8Array.from(content).buffer,
    )
    await writable.close()
  } catch (error) {
    try {
      await writable.abort()
    } catch {
      // A failed close may already have closed/errored the stream.
      // Cleanup must not replace the original write failure.
    }
    throw error
  }
}
