/**
 * Capability URLs for generated media and preset downloads.
 *
 * <img>/<video> and browser downloads cannot attach the Host's authenticated API headers,
 * and the Desktop page is served from a different origin than its Host. The Host therefore
 * signs one resource per URL with an install-local secret; the route only serves what the
 * signature names. The API key and ComfyUI address never reach the browser.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const COMFY_MEDIA_PREFIX = '/workspace-studio/comfyui-media'
export const COMFY_MEDIA_PATH = `${COMFY_MEDIA_PREFIX}/media`
export const COMFY_EXPORT_PATH = `${COMFY_MEDIA_PREFIX}/export`

const SECRET_NAME = 'media.key'
const EXPORT_TTL_MS = 10 * 60 * 1000

function validRef(ref) {
  if (ref === null || typeof ref !== 'object') return undefined
  const filename = typeof ref.filename === 'string' ? ref.filename : ''
  const subfolder = typeof ref.subfolder === 'string' ? ref.subfolder : ''
  const type = typeof ref.type === 'string' && ref.type !== '' ? ref.type : 'output'
  if (filename === '' || filename === '.' || filename === '..') return undefined
  if (/[\\/\0]/u.test(filename)) return undefined
  if (filename.length > 512) return undefined
  if (subfolder.length > 1024 || subfolder.includes('\0')) return undefined
  const normalized = subfolder.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  if (normalized !== ''
    && normalized.split('/').some(segment => segment === '..' || segment === '.' || segment === '')) return undefined
  if (!['input', 'output', 'temp'].includes(type)) return undefined
  return { filename, subfolder: normalized, type }
}

function encodeToken(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return body
}

function decodeToken(token) {
  if (typeof token !== 'string' || token.length > 8192) return undefined
  const dot = token.lastIndexOf('.')
  if (dot <= 0 || dot === token.length - 1) return undefined
  try {
    const value = JSON.parse(Buffer.from(token.slice(0, dot), 'base64url').toString('utf8'))
    return { payload: value, signature: token.slice(dot + 1), body: token.slice(0, dot) }
  } catch {
    return undefined
  }
}

/** Create the signer and persist its key beside the library so old chat links survive restarts. */
export async function createMediaSigner(dataDir) {
  const secretPath = join(dataDir, SECRET_NAME)
  let secret
  try {
    const raw = (await readFile(secretPath, 'utf8')).trim()
    const bytes = Buffer.from(raw, 'base64')
    if (bytes.byteLength >= 16) secret = bytes
  } catch {
    // create below
  }
  if (secret === undefined) {
    secret = randomBytes(32)
    await mkdir(dirname(secretPath), { recursive: true })
    await writeFile(secretPath, `${secret.toString('base64')}\n`, { encoding: 'utf8', mode: 0o600 })
  }

  const sign = (body) => createHmac('sha256', secret).update(body).digest('base64url')

  const make = (payload) => {
    const body = encodeToken(payload)
    return `${body}.${sign(body)}`
  }

  const check = (token) => {
    const decoded = decodeToken(token)
    if (decoded === undefined) return undefined
    const expected = Buffer.from(sign(decoded.body), 'base64url')
    const actual = Buffer.from(decoded.signature, 'base64url')
    if (expected.byteLength !== actual.byteLength || !timingSafeEqual(expected, actual)) return undefined
    return decoded.payload
  }

  return {
    mediaToken(ref) {
      const checked = validRef(ref)
      if (checked === undefined) return undefined
      return make({ k: 'media', f: checked.filename, s: checked.subfolder, t: checked.type })
    },
    readMediaToken(token) {
      const payload = check(token)
      if (payload === undefined || payload.k !== 'media') return undefined
      return validRef({ filename: payload.f, subfolder: payload.s, type: payload.t })
    },
    mediaUrl(ref, base) {
      const token = this.mediaToken(ref)
      if (token === undefined) return undefined
      const file = encodeURIComponent(ref.filename)
      return `${base}${COMFY_MEDIA_PATH}?token=${encodeURIComponent(token)}&file=${file}`
    },
    exportUrl(ids, filename, base, now = Date.now()) {
      const list = Array.isArray(ids) ? ids.filter(id => typeof id === 'string' && id !== '') : []
      if (list.length === 0 || list.length > 500) return undefined
      const token = make({ k: 'export', ids: list, f: filename, e: now + EXPORT_TTL_MS })
      return `${base}${COMFY_EXPORT_PATH}?token=${encodeURIComponent(token)}`
    },
    readExportToken(token, now = Date.now()) {
      const payload = check(token)
      if (payload === undefined || payload.k !== 'export') return undefined
      if (typeof payload.e !== 'number' || payload.e < now) return undefined
      if (!Array.isArray(payload.ids) || payload.ids.length === 0 || payload.ids.length > 500) return undefined
      const ids = payload.ids.filter(id => typeof id === 'string' && id !== '')
      if (ids.length === 0) return undefined
      return { ids, filename: typeof payload.f === 'string' ? payload.f : 'dsh-comfyui-presets.zip' }
    },
  }
}
