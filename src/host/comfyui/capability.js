/**
 * Token-gated media/download entries. These are the only ComfyUI URLs a browser can
 * open without the Host API's credentials: <img>, <video> and native downloads cannot
 * attach headers, and the Desktop shell's page origin differs from its Host. Every
 * response is still produced by this Host; the token only names the one resource.
 */
import { Buffer } from 'node:buffer'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { sendJson } from './http.js'
import { guessContentType } from './comfyui.js'
import { buildExportPackage } from './transfer.js'
import { COMFY_EXPORT_PATH, COMFY_MEDIA_PATH } from './media.js'

const SAFE_MEDIA = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/flac',
  'audio/mp4',
  'audio/aac',
  'audio/opus',
])

const EXPORT_NAME = /^[A-Za-z0-9._-]+\.zip$/u

function mediaType(ref) {
  const type = guessContentType(ref.filename).toLowerCase()
  return SAFE_MEDIA.has(type) ? type : undefined
}

async function relayMedia(request, response, runtime, ref) {
  const contentType = mediaType(ref)
  if (contentType === undefined) {
    sendJson(response, 415, { error: '不支持的媒体类型' })
    return
  }
  const client = runtime.createClient(await runtime.getApiKey())
  const method = request.method === 'HEAD' ? 'HEAD' : 'GET'
  const { status, headers, body } = await client.fetchViewStreamed(ref, request.headers.range, method)
  response.writeHead(status, {
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
    'cross-origin-resource-policy': 'cross-origin',
    'x-content-type-options': 'nosniff',
    ...(headers.get('content-length') !== null ? { 'content-length': headers.get('content-length') } : {}),
    ...(headers.get('content-range') !== null ? { 'content-range': headers.get('content-range') } : {}),
  })
  if (method === 'HEAD' || body === null) {
    response.end()
    return
  }
  await pipeline(Readable.fromWeb(body), response)
}

async function relayExport(request, response, runtime, token) {
  const checked = runtime.readExportToken(token)
  if (checked === undefined) {
    sendJson(response, 403, { error: '下载链接无效或已过期' })
    return
  }
  const result = await buildExportPackage(runtime, checked.ids)
  if (!result.ok) {
    sendJson(response, 400, { error: result.error })
    return
  }
  const filename = EXPORT_NAME.test(checked.filename) ? checked.filename : 'dsh-comfyui-presets.zip'
  const bytes = result.bytes instanceof Uint8Array ? result.bytes : new Uint8Array(result.bytes)
  response.writeHead(200, {
    'content-type': 'application/zip',
    'content-length': String(bytes.byteLength),
    'cache-control': 'no-store',
    'content-disposition': `attachment; filename="${filename}"`,
    'cross-origin-resource-policy': 'cross-origin',
    'x-content-type-options': 'nosniff',
  })
  if (request.method === 'HEAD') {
    response.end()
    return
  }
  response.end(Buffer.from(bytes))
}

/** Handle a request under the token-gated media prefix, or return false. */
export async function handleComfyCapabilityRequest(runtime, req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'method not allowed' })
    return true
  }
  if (url.pathname === COMFY_MEDIA_PATH) {
    const token = url.searchParams.get('token') ?? ''
    const ref = runtime.readMediaToken(token)
    if (ref === undefined) {
      sendJson(res, 403, { error: '媒体链接无效' })
      return true
    }
    try {
      await relayMedia(req, res, runtime, ref)
    } catch (error) {
      if (res.headersSent) {
        try { res.end() } catch { /* already closed */ }
      } else {
        sendJson(res, 502, { error: error instanceof Error ? error.message : String(error) })
      }
    }
    return true
  }
  if (url.pathname === COMFY_EXPORT_PATH) {
    const token = url.searchParams.get('token') ?? ''
    try {
      await relayExport(req, res, runtime, token)
    } catch (error) {
      if (res.headersSent) {
        try { res.end() } catch { /* already closed */ }
      } else {
        sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    }
    return true
  }
  return false
}
