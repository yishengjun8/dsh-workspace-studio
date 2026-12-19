/**
 * Compatibility helpers for the ported ComfyUI panel. Every call goes through
 * workspace-studio's single transport (`comfyRequest`), with legacy `/comfyui/...` paths
 * resolved against the route mirror there.
 */
import { comfyRequest } from '../../api.js'

export function getJson(url) {
  return comfyRequest(url, { method: 'GET', accept: 'application/json' })
}

export async function getList(url, key) {
  const data = await getJson(url)
  const list = data[key]
  if (Array.isArray(list)) return list
  throw new Error(typeof data.error === 'string' ? data.error : `unexpected response from ${url}`)
}

export function postJson(url, body) {
  return comfyRequest(url, { method: 'POST', body })
}

/** POST raw bytes (imported preset zip, skill-pack file) and read the JSON reply. */
export function postRaw(url, bytes) {
  return comfyRequest(url, {
    method: 'POST',
    body: bytes,
    contentType: 'application/octet-stream',
    accept: 'application/json',
  })
}

/** POST multipart form data; the browser supplies the boundary. */
export function postForm(url, form) {
  return comfyRequest(url, { method: 'POST', body: form, accept: 'application/json' })
}

/** Read one binary response (skill-pack image preview). */
export function getBinary(url) {
  return comfyRequest(url, { method: 'GET', binary: true, accept: '*/*' })
}
