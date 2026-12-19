/**
 * The few ComfyUI endpoints that are new to this integration rather than a port of
 * the old plugin's routes: minting a signed media URL for a panel-constructed
 * preview, and preparing a signed preset download.
 */
import { readJsonObject, sendJson } from '../http.js'
import { buildExportPackage } from './transfer.js'

/* The old plugin's data is small; a few hundred ids is still far below this. */
const EXPORT_REQUEST_MAX_BYTES = 64 * 1024
const MEDIA_URL_MAX_BYTES = 16 * 1024

function stamp() {
  const d = new Date()
  const p = (n, width = 2) => String(n).padStart(width, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}-${Math.random().toString(36).slice(2, 8)}`
}

export async function handleComfyExtraRoute(ctx, config, runtime, req, res, url, apiPrefix) {
  if (url.pathname === `${apiPrefix}/comfyui/media-url`) {
    const payload = await readJsonObject(req, config, MEDIA_URL_MAX_BYTES)
    const file = typeof payload?.file === 'string' ? payload.file : ''
    const subfolder = typeof payload?.subfolder === 'string' ? payload.subfolder : ''
    const type = typeof payload?.type === 'string' ? payload.type : 'output'
    const signed = runtime.mediaUrl({ filename: file, subfolder, type })
    if (signed === undefined) {
      sendJson(req, res, 200, { ok: false, error: '无法生成媒体地址' })
      return true
    }
    sendJson(req, res, 200, { ok: true, url: signed })
    return true
  }
  if (url.pathname === `${apiPrefix}/comfyui/workflows/export-link`) {
    const payload = await readJsonObject(req, config, EXPORT_REQUEST_MAX_BYTES)
    const ids = Array.isArray(payload?.ids)
      ? [...new Set(payload.ids.filter(id => typeof id === 'string' && id !== ''))]
      : []
    if (ids.length === 0) {
      sendJson(req, res, 200, { ok: false, error: '请先选择要导出的工作流' })
      return true
    }
    const built = await buildExportPackage(runtime, ids)
    if (!built.ok) {
      sendJson(req, res, 200, { ok: false, error: built.error })
      return true
    }
    const filename = `dsh-comfyui-presets-${stamp()}.zip`
    const urlText = runtime.exportUrl(ids, filename)
    if (urlText === undefined) {
      sendJson(req, res, 200, { ok: false, error: '无法生成下载地址' })
      return true
    }
    sendJson(req, res, 200, {
      ok: true,
      url: urlText,
      filename,
      count: built.count,
      names: built.names,
      warnings: built.warnings,
    })
    return true
  }
  return false
}
