import { sendPhotoFrames } from '../footprints/footprintsApi'
import type { PhotoUpload } from '../footprints/footprintsData'

export function newTravelId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export async function travelRequest<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      signal,
      headers: {
        ...(method === 'GET' ? {} : { 'X-Elsewhere-Request': '1' }),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('Could not reach the server. Please try again.')
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { message?: string } | null
    throw new Error(payload?.message ?? (response.status === 401 ? 'Please sign in again.' : 'The request could not be completed.'))
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export function prepareTravelPhotos() {
  const paths = new Map<string, string>()
  const uploads = new Map<string, PhotoUpload>()

  return async (src: string) => {
    if (!src.startsWith('data:')) return src
    const existing = paths.get(src)
    if (existing) return existing

    const upload = uploads.get(src) ?? { onProgress: () => undefined }
    uploads.set(src, upload)
    const id = await sendPhotoFrames(src, upload)
    const result = await travelRequest<{ src: string }>(`/travel-media/${id}`, 'POST')
    uploads.delete(src)
    paths.set(src, result.src)
    return result.src
  }
}
