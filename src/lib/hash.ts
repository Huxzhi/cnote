/** Stable SHA-256 identity for text encoded as UTF-8. */
export async function hashText(content: string): Promise<string> {
  return hashBytes(new TextEncoder().encode(content))
}

export async function hashBytes(content: Uint8Array): Promise<string> {
  const bytes = content.buffer instanceof ArrayBuffer
    ? new Uint8Array(content.buffer, content.byteOffset, content.byteLength)
    : Uint8Array.from(content)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}
