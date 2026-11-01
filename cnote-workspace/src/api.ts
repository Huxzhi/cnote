/**
 * Same-origin API used by the cnote client. Kept in its own module so the
 * workspace store can load and save files without importing React UI code.
 */
const API = '/api/vault-index'

export async function api(action, body = {}) {
  const response = await fetch(`${API}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error(`HTTP ${response.status}`)
  }
  if (payload !== null && typeof payload === 'object' && payload.ok === true) {
    return payload.value
  }
  const message =
    payload && typeof payload === 'object' && payload.error && typeof payload.error.message === 'string'
      ? payload.error.message
      : `HTTP ${response.status}`
  throw new Error(message)
}
