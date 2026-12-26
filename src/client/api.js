/* The plugin's ONLY network layer.
 *
 * Every request goes through `request`, so the bounded timeout, same-origin credentials, the
 * accept/content-type headers, failure normalization and the invalid-response contract exist
 * exactly once; each endpoint is then a few lines naming its route, its query/body and the failure
 * locale keys, with no fetch boilerplate repeated.
 */
import { API_PREFIX, ENCODING_FALLBACK, ENCODING_LABEL_FALLBACK, MINDMAP_LOAD_TIMEOUT_MS, MINDMAP_MODELS_CACHE_MS, MINDMAP_SYNC_TIMEOUT_MS, PERMISSIONS_REQUEST_TIMEOUT_MS, RUN_PROBE_REQUEST_TIMEOUT_MS, RUN_STATUS_TIMEOUT_MS, TOKEN_STATS_TIMEOUT_MS, UPDATE_CHECK_TIMEOUT_MS, UPDATE_DOWNLOAD_TIMEOUT_MS, VCS_STATUS_TIMEOUT_MS } from './constants.js'
import { localeIsZh, translate } from './locale/index.js'

/* Bounded request timeouts: a hung Host must not leave the UI loading/saving forever; withTimeout merges the caller's signal, falling back to the signal alone when the timeout APIs are unavailable. */
const REQUEST_TIMEOUT_MS = 30_000
const MINDMAP_LLM_TIMEOUT_MS = 60_000
/* AI composition runs one model call on the Host; it is bounded like the mind-map summaries. */
const MUSIC_LLM_TIMEOUT_MS = 90_000

/** The client's mirror of the Host route table (src/host/index.js), one entry per endpoint this
 *  bundle calls; scripts/check-api-surface.mjs asserts the two agree, so a rename cannot survive as
 *  a runtime 404. `failure` is the code/locale-key pair a non-2xx answer reports; `invalid` the
 *  locale key for a 2xx body that does not match the documented shape. */
const ROUTES = Object.freeze({
  encodings: { path: '/encodings' },
  file: { path: '/file', invalid: 'error.invalid-response.file' },
  tree: { path: '/tree', invalid: 'error.invalid-response.tree' },
  search: { path: '/search', failure: { code: 'search-failed', key: 'error.search-failed' }, invalid: 'error.invalid-response.search' },
  entry: { path: '/entry', failure: { code: 'entry-failed', key: 'error.entry-failed' }, invalid: 'error.invalid-response.entry' },
  fs: { path: '/fs', failure: { code: 'fs-failed', key: 'error.fs-failed' }, invalid: 'error.invalid-response.fs' },
  reveal: { path: '/reveal', failure: { code: 'reveal-failed', key: 'error.reveal-failed.http' }, invalid: 'error.invalid-response.reveal' },
  open: { path: '/open', failure: { code: 'open-failed', key: 'error.open-failed.http' }, invalid: 'error.invalid-response.open' },
  raw: { path: '/raw' },
  externalFile: { path: '/external-file', failure: { code: 'external-file-failed', key: 'error.external-file-failed' }, invalid: 'error.invalid-response.external' },
  siteToken: { path: '/site-token', invalid: 'error.invalid-response.file' },
  context: { path: '/context', failure: { code: 'context-failed', key: 'error.context-failed' }, invalid: 'error.invalid-response.context' },
  draft: { path: '/draft', failure: { code: 'draft-read-failed', key: 'error.draft-failed' }, invalid: 'error.invalid-response.draft' },
  draftTree: { path: '/draft-tree', failure: { code: 'draft-tree-failed', key: 'error.draft-failed' }, invalid: 'error.invalid-response.draft' },
  vcs: { path: '/vcs', failure: { code: 'vcs-failed', key: 'error.vcs-failed' }, invalid: 'error.invalid-response.vcs' },
  vcsBase: { path: '/vcs-base', failure: { code: 'vcs-failed', key: 'error.vcs-failed' }, invalid: 'error.invalid-response.vcs' },
  tokenStats: { path: '/token-stats', failure: { code: 'token-stats-failed', key: 'error.token-stats-failed' }, invalid: 'error.invalid-response.token-stats' },
  collections: { path: '/collections', invalid: 'error.run-failed' },
  run: { path: '/run', invalid: 'error.run-failed' },
  runPlan: { path: '/run/plan', invalid: 'error.run-failed' },
  runStatus: { path: '/run/status', invalid: 'error.run-failed' },
  runStop: { path: '/run/stop', invalid: 'error.run-failed' },
  runPolicy: { path: '/run/policy', invalid: 'error.run-failed' },
  runInterpreters: { path: '/run/interpreters', invalid: 'error.run-failed' },
  runProbe: { path: '/run/probe', invalid: 'error.run-failed' },
  permissions: { path: '/permissions', failure: { code: 'permissions-failed', key: 'error.permissions-failed' }, invalid: 'error.invalid-response.permissions' },
  permissionsPending: { path: '/permissions/pending', failure: { code: 'permissions-failed', key: 'error.permissions-failed' }, invalid: 'error.invalid-response.permissions' },
  permissionsConfig: { path: '/permissions/config', failure: { code: 'permissions-failed', key: 'error.permissions-failed' }, invalid: 'error.invalid-response.permissions' },
  permissionsAiCache: { path: '/permissions/ai-cache', failure: { code: 'permissions-failed', key: 'error.permissions-failed' }, invalid: 'error.invalid-response.permissions' },
  updateCheck: { path: '/update/check', failure: { code: 'update-failed', key: 'error.update-failed' }, invalid: 'error.invalid-response.update' },
  updateInstalled: { path: '/update/installed', failure: { code: 'update-failed', key: 'error.update-failed' }, invalid: 'error.invalid-response.update' },
  updateDownload: { path: '/update/download', failure: { code: 'update-download-failed', key: 'error.update-download-failed' }, invalid: 'error.invalid-response.update' },
  mindmapDoc: { path: '/mindmap-doc', invalid: 'error.invalid-response.mindmap' },
  mindmapIndex: { path: '/mindmap-doc/index', invalid: 'error.invalid-response.mindmap' },
  mindmapSync: { path: '/mindmap-doc/sync', invalid: 'error.invalid-response.mindmap' },
  mindmapRename: { path: '/mindmap-doc/rename', invalid: 'error.invalid-response.mindmap' },
  mindmapModels: { path: '/mindmap-doc/models', invalid: 'error.invalid-response.mindmap' },
  mindmapRegenerate: { path: '/mindmap-doc/regenerate-summary', invalid: 'error.invalid-response.mindmap' },
  mindmapRegenerateAll: { path: '/mindmap-doc/regenerate-all', invalid: 'error.invalid-response.mindmap' },
  mindmapRegenerateSessions: { path: '/mindmap-doc/regenerate-session-summaries', invalid: 'error.invalid-response.mindmap' },
  mindmapSummarize: { path: '/mindmap-doc/summarize-session', invalid: 'error.invalid-response.mindmap' },
  mindmapForkCleanup: { path: '/mindmap-doc/fork-cleanup', invalid: 'error.invalid-response.mindmap' },
  musicCompose: { path: '/music/compose', failure: { code: 'music-compose-failed', key: 'error.music.compose-failed' }, invalid: 'error.invalid-response.music' },
  musicSave: { path: '/music/save', failure: { code: 'music-save-failed', key: 'error.music.save-failed' }, invalid: 'error.invalid-response.music' },
  musicLoad: { path: '/music/load', failure: { code: 'music-load-failed', key: 'error.music.load-failed' }, invalid: 'error.invalid-response.music' },
  musicList: { path: '/music/list', failure: { code: 'music-list-failed', key: 'error.music.list-failed' }, invalid: 'error.invalid-response.music' },
  musicExport: { path: '/music/export', failure: { code: 'music-export-failed', key: 'error.music.export-failed' }, invalid: 'error.invalid-response.music' },
  musicSchema: { path: '/music/schema', failure: { code: 'music-schema-failed', key: 'error.music.schema-failed' }, invalid: 'error.invalid-response.music' },
  musicSampleManifest: { path: '/music/samples/manifest', failure: { code: 'music-samples-failed', key: 'error.music.samples-failed' }, invalid: 'error.invalid-response.music' },
  musicSampleFile: { path: '/music/samples/file', failure: { code: 'music-sample-failed', key: 'error.music.samples-failed' } },
  musicCache: { path: '/music/cache', failure: { code: 'music-cache-failed', key: 'error.music.cache-failed' }, invalid: 'error.invalid-response.music-cache' },
  musicCacheItem: { path: '/music/cache/item', failure: { code: 'music-cache-failed', key: 'error.music.cache-failed' }, invalid: 'error.invalid-response.music-cache' },
  musicCollab: { path: '/music/collab', failure: { code: 'music-collab-failed', key: 'error.music.collab-failed' } },
  musicCollabPatch: { path: '/music/collab/patch', failure: { code: 'music-collab-failed', key: 'error.music.collab-failed' } },
  musicCollabAck: { path: '/music/collab/patch/ack', failure: { code: 'music-collab-failed', key: 'error.music.collab-failed' } },
  musicJobs: { path: '/music/jobs', failure: { code: 'music-collab-failed', key: 'error.music.collab-failed' } },
  musicJobsAck: { path: '/music/jobs/ack', failure: { code: 'music-collab-failed', key: 'error.music.collab-failed' } },
  workshopActivation: { path: '/workshop-activation', failure: { code: 'workshop-activation-failed', key: 'error.workshop.activation-failed' }, invalid: 'error.invalid-response.workshop-activation' },
  /* ComfyUI workshop: every route the Host exposes under /comfyui, mirrored here. The legacy
     paths are mapped once in COMFY_ROUTE_TABLE below; the single transport still lives here. */
  comfyConfig: { path: '/comfyui/config', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyTest: { path: '/comfyui/test', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflows: { path: '/comfyui/workflows', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowRecognize: { path: '/comfyui/workflows/recognize', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowInputOptions: { path: '/comfyui/workflows/input-options', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowRefreshParams: { path: '/comfyui/workflows/refresh-params', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowRun: { path: '/comfyui/workflows/run', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowDelete: { path: '/comfyui/workflows/delete', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowSkill: { path: '/comfyui/workflows/skill', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowSkillImport: { path: '/comfyui/workflows/skill/import', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowSkillReveal: { path: '/comfyui/workflows/skill/reveal', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowSkillRaw: { path: '/comfyui/workflows/skill/raw', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' } },
  comfyWorkflowImportAnalyze: { path: '/comfyui/workflows/import/analyze', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowImportApply: { path: '/comfyui/workflows/import/apply', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyWorkflowExportLink: { path: '/comfyui/workflows/export-link', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyComfyWorkflows: { path: '/comfyui/comfy-workflows', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyComfyWorkflowAnalyze: { path: '/comfyui/comfy-workflows/analyze', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyComfyWorkflowExtract: { path: '/comfyui/comfy-workflows/extract', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyLoadarea: { path: '/comfyui/loadarea', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyCurrentImage: { path: '/comfyui/current-image', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyUpload: { path: '/comfyui/upload', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyMediaSize: { path: '/comfyui/media-size', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyMediaLookup: { path: '/comfyui/media-lookup', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyMediaHash: { path: '/comfyui/media-hash', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyMediaUrl: { path: '/comfyui/media-url', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyAssets: { path: '/comfyui/assets', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyAssetsDelete: { path: '/comfyui/assets/delete', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyAssetsIngest: { path: '/comfyui/assets/ingest', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyQueue: { path: '/comfyui/queue', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyJobs: { path: '/comfyui/jobs', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyJobsMedia: { path: '/comfyui/jobs/media', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
  comfyJobsActions: { path: '/comfyui/jobs/actions', failure: { code: 'comfyui-failed', key: 'error.comfyui-failed' }, invalid: 'error.invalid-response.comfyui' },
})

const DEFAULT_FAILURE = Object.freeze({ code: 'request-failed', key: 'error.request-failed' })
/* Legacy ComfyUI endpoint paths used by the ported panel -> this plugin's route mirror. Keeping
   one explicit table means the route-mirror guard sees every entry and the panel's existing
   call sites do not have to invent new names. */
const COMFY_ROUTE_TABLE = Object.freeze({
  '/comfyui/config': ROUTES.comfyConfig,
  '/comfyui/test': ROUTES.comfyTest,
  '/comfyui/workflows': ROUTES.comfyWorkflows,
  '/comfyui/workflows/recognize': ROUTES.comfyWorkflowRecognize,
  '/comfyui/workflows/input-options': ROUTES.comfyWorkflowInputOptions,
  '/comfyui/workflows/refresh-params': ROUTES.comfyWorkflowRefreshParams,
  '/comfyui/workflows/run': ROUTES.comfyWorkflowRun,
  '/comfyui/workflows/delete': ROUTES.comfyWorkflowDelete,
  '/comfyui/workflows/skill': ROUTES.comfyWorkflowSkill,
  '/comfyui/workflows/skill/import': ROUTES.comfyWorkflowSkillImport,
  '/comfyui/workflows/skill/reveal': ROUTES.comfyWorkflowSkillReveal,
  '/comfyui/workflows/skill/raw': ROUTES.comfyWorkflowSkillRaw,
  '/comfyui/workflows/import/analyze': ROUTES.comfyWorkflowImportAnalyze,
  '/comfyui/workflows/import/apply': ROUTES.comfyWorkflowImportApply,
  '/comfyui/workflows/export-link': ROUTES.comfyWorkflowExportLink,
  '/comfyui/comfy-workflows': ROUTES.comfyComfyWorkflows,
  '/comfyui/comfy-workflows/analyze': ROUTES.comfyComfyWorkflowAnalyze,
  '/comfyui/comfy-workflows/extract': ROUTES.comfyComfyWorkflowExtract,
  '/comfyui/loadarea': ROUTES.comfyLoadarea,
  '/comfyui/current-image': ROUTES.comfyCurrentImage,
  '/comfyui/upload': ROUTES.comfyUpload,
  '/comfyui/media-size': ROUTES.comfyMediaSize,
  '/comfyui/media-lookup': ROUTES.comfyMediaLookup,
  '/comfyui/media-hash': ROUTES.comfyMediaHash,
  '/comfyui/media-url': ROUTES.comfyMediaUrl,
      '/comfyui/assets': ROUTES.comfyAssets,
      '/comfyui/assets/delete': ROUTES.comfyAssetsDelete,
      '/comfyui/assets/ingest': ROUTES.comfyAssetsIngest,
  '/comfyui/queue': ROUTES.comfyQueue,
  '/comfyui/jobs': ROUTES.comfyJobs,
  '/comfyui/jobs/media': ROUTES.comfyJobsMedia,
  '/comfyui/jobs/actions': ROUTES.comfyJobsActions,
})
/* The mind-map endpoints that run a synchronous LLM call on the Host and therefore need the long timeout. */
const MINDMAP_LLM_ROUTES = new Set([ROUTES.mindmapRegenerate.path, ROUTES.mindmapRegenerateAll.path, ROUTES.mindmapSummarize.path])

function withTimeout(signal, timeoutMs) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    const timeout = AbortSignal.timeout(timeoutMs)
    if (signal === undefined || signal === null) return timeout
    if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout])
  }
  return signal
}

/** Query string of a route: a URLSearchParams instance is used as-is, a plain object is encoded with
 *  undefined/null entries dropped (so a caller can pass optional coordinates directly). */
function queryString(query) {
  if (query === undefined || query === null) return ''
  const params = query instanceof URLSearchParams ? query : new URLSearchParams(
    Object.entries(query).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => [key, String(value)]),
  )
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

/**
 * The one request path every endpoint uses.
 * @param route - one ROUTES entry.
 * @param options.method - HTTP verb (default GET).
 * @param options.query - URLSearchParams or plain object.
 * @param options.body - a JSON-serializable value, a string (sent verbatim with `contentType`), or raw bytes.
 * @param options.contentType - override for a string/byte body.
 * @param options.headers - extra request headers (e.g. the save route's If-Match).
 * @param options.keepalive - let the browser complete the request while the document goes away
 *   (the page-hide draft flush); the body budget is small, so only the draft envelope uses it.
 * @param options.timeoutMs - bounded request timeout (default REQUEST_TIMEOUT_MS).
 * @param options.signal - caller abort signal.
 * @param options.decode - maps the parsed payload to the value the caller wants; returning undefined
 *   rejects the response as malformed. Receives the HTTP status so the error can name it.
 */
async function request(route, options = {}) {
  const { binary = false, method = 'GET', query, body, contentType, accept = binary ? 'audio/ogg' : 'application/json', headers: extraHeaders, keepalive = false, timeoutMs = REQUEST_TIMEOUT_MS, signal, decode } = options
  const headers = { accept, ...extraHeaders }
  let payloadBody
  if (body !== undefined) {
    if (typeof body === 'string') {
      headers['content-type'] = contentType ?? 'text/plain; charset=utf-8'
      payloadBody = body
    } else if (body instanceof Uint8Array || body instanceof ArrayBuffer) {
      headers['content-type'] = contentType ?? 'application/octet-stream'
      payloadBody = body
    } else if (typeof FormData !== 'undefined' && body instanceof FormData) {
      /* Multipart upload (ComfyUI's /upload contract): leave Content-Type alone so the browser
         supplies the boundary. This is still the single transport path. */
      payloadBody = body
    } else {
      headers['content-type'] = 'application/json'
      payloadBody = JSON.stringify(body)
    }
  }
  /* `absolute` routes are document-relative URLs of OTHER packages (the harness's own api/… reads). */
  const url = route.absolute === true ? route.path : `${API_PREFIX}${route.path}${queryString(query)}`
  const response = await fetch(url, {
    method,
    headers,
    credentials: 'same-origin',
    signal: withTimeout(signal, timeoutMs),
    body: payloadBody,
    ...(keepalive ? { keepalive: true } : {}),
  })
  if (!response.ok) {
    const failure = route.failure ?? DEFAULT_FAILURE
    throw await responseFailure(response, failure.code, failure.key)
  }
  if (binary) return response.arrayBuffer()
  let payload
  try {
    payload = await response.json()
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw invalidResponse(route, response.status)
  }
  if (decode === undefined) return payload
  const value = decode(payload, response.status)
  if (value === undefined) throw invalidResponse(route, response.status)
  return value
}

/**
 * One ComfyUI request. The argument keeps the legacy `/comfyui/...` path (query string
 * included) so the ported panel code can stay close to its original shape; internally it is
 * resolved through the route mirror above and sent by the same single transport.
 */
export function comfyRequest(legacyPath, options = {}) {
  const marker = legacyPath.indexOf('?')
  const path = marker < 0 ? legacyPath : legacyPath.slice(0, marker)
  const route = COMFY_ROUTE_TABLE[path]
  if (route === undefined) throw new Error(`workspace-studio: unknown ComfyUI route ${path}`)
  const search = marker < 0 ? undefined : new URLSearchParams(legacyPath.slice(marker + 1))
  const long = path === '/comfyui/upload'
    || path === '/comfyui/workflows/import/analyze'
    || path === '/comfyui/workflows/import/apply'
    || path === '/comfyui/workflows/export-link'
  return request(route, {
    ...options,
    query: options.query ?? search,
    timeoutMs: options.timeoutMs ?? (long ? 300_000 : 120_000),
  })
}

function invalidResponse(route, status) {
  return new WorkspaceApiError('invalid-response', apiErrorMessage(undefined, undefined, route.invalid ?? 'error.invalid-response.file', { status }), status)
}

/* Fetch the server's authoritative encoding list once; keep the fallback if the request fails. */
let encodingCache = ENCODING_FALLBACK
export async function fetchEncodings() {
  try {
    const list = await request(ROUTES.encodings, {
      decode: (payload) => (Array.isArray(payload?.encodings)
        ? payload.encodings.filter(encoding => typeof encoding?.id === 'string' && typeof encoding?.label === 'string')
        : undefined),
    })
    if (list.length > 0) encodingCache = list
  } catch {
    // keep the built-in fallback
  }
  return encodingCache
}
export function encodingLabel(id) {
  const localized = translate(`encoding.${id}`)
  if (localized !== `encoding.${id}`) return localized
  const found = encodingCache.find(encoding => encoding.id === id)
  if (found !== undefined) return found.label
  return ENCODING_LABEL_FALLBACK[id] ?? String(id ?? '')
}

/* Localize a plugin-API error: zh keeps the server message verbatim; en maps known error codes through the dictionary, falling back to the server message or the wrapper key. */
export function apiErrorMessage(code, serverMessage, fallbackKey, params) {
  if (localeIsZh() && typeof serverMessage === 'string' && serverMessage !== '') return serverMessage
  if (code !== undefined) {
    const localized = translate(`error.${code}`)
    if (localized !== `error.${code}`) return localized
  }
  if (typeof serverMessage === 'string' && serverMessage !== '') return serverMessage
  return translate(fallbackKey, params)
}

export class WorkspaceApiError extends Error {
  constructor(code, message, status) {
    super(message)
    this.name = 'WorkspaceApiError'
    this.code = code
    this.status = status
  }
}
/* Build the error of a failed JSON response; unexpected 500s carry the Host's internal `detail` so a state-dependent failure is diagnosable. */
function apiFailure(failure, fallbackCode, fallbackKey, status) {
  const code = typeof failure?.code === 'string' ? failure.code : fallbackCode
  const message = apiErrorMessage(code, typeof failure?.message === 'string' ? failure.message : undefined, fallbackKey, { status })
  const detail = typeof failure?.detail === 'string' && failure.detail !== '' ? failure.detail : undefined
  const error = new WorkspaceApiError(code, detail === undefined ? message : `${message}: ${detail}`, status)
  if (detail !== undefined) error.detail = detail
  /* Structured payload (e.g. { currentGeneration } on a draft conflict) rides along so callers can recover without parsing prose. */
  if (failure?.data !== undefined && failure.data !== null) error.data = failure.data
  return error
}
/* Build the failure of a NON-2xx response whose body may not be JSON: the endpoint's fallback code carries the status so callers still get a sane code + message. */
async function responseFailure(response, fallbackCode, fallbackKey) {
  let failure
  try {
    failure = await response.json()
  } catch {
    failure = undefined
  }
  return apiFailure(failure?.error, fallbackCode, fallbackKey, response.status)
}

/* The two read endpoints behind the explorer, reachable through the generic `requestJson` below:
   naming them here keeps the dynamic lookup bounded to this explicit map instead of an arbitrary key. */
const READ_ROUTES = Object.freeze({ tree: ROUTES.tree, file: ROUTES.file })

/* One workspace file's tree listing or text preview.
   A 200 body that breaks the contract is a Host anomaly, not a render-time crash. */
export function requestJson(endpoint, workspaceId, path, signal, encoding) {
  return request(READ_ROUTES[endpoint], {
    query: { workspaceId, path, encoding: encoding === undefined || encoding === null ? undefined : encoding },
    signal,
    decode: (payload) => {
      if (endpoint === 'tree') return Array.isArray(payload?.entries) ? payload : undefined
      return typeof payload?.content === 'string' ? payload : undefined
    },
  })
}
/* Read one JSON route that is NOT this plugin's API — the harness's own `api/changes.*` behind the
   change-review tab. The URL is verbatim (document-relative, inside the connection's own
   authentication fence) while every `request` transport rule still applies; a failure rejects with
   a normalized WorkspaceApiError whose `status` tells a 404 from a real error, so no second fetch
   path exists. */
export function readHarnessJson(relativeUrl, signal) {
  return request({ path: relativeUrl, absolute: true, invalid: 'error.invalid-response.file' }, { signal })
}
/* The URL of a workspace file's raw bytes for the "open in new window" tab action: a same-origin navigation the Host serves with a sandbox CSP. */
export function rawFileUrl(workspaceId, path) {
  const query = new URLSearchParams({ workspaceId: String(workspaceId), path })
  return `${API_PREFIX}${ROUTES.raw.path}?${query}`
}
/* Mint the HTML preview's site token. The returned prefix becomes the preview frame's <base>, so
   every relative URL of the previewed document — images and fonts, CSS url() references, paths a
   page script builds at runtime — is fetched from the token-gated read-only site route inside the
   workspace instead of the GUI's own origin (what a srcdoc document otherwise resolves against).
   Root-relative, like every other API URL of this plugin. */
export function mintPreviewSite(workspaceId, path, signal) {
  return request(ROUTES.siteToken, {
    query: { path, workspaceId: workspaceId === undefined || workspaceId === null || workspaceId === '' ? undefined : workspaceId },
    signal,
    decode: (payload) => (typeof payload?.prefix === 'string' && payload.prefix !== '' ? payload.prefix : undefined),
  })
}
/* Absolute form of a same-document API URL, used only by the new-window action.   A served Web page is same-origin with its Host, so the document-relative URL stays
   untouched (and a mounted deployment keeps working). The Desktop shell serves the page
   from dsh-app://app while the Host listens on a loopback HTTP origin, and its
   window-open handler routes http(s) to the system browser while denying every other
   scheme: only there does the href have to be absolute. The transport global is read
   lazily because the shell sets it before any plugin bundle materializes. */
export function hostAbsoluteHref(relative) {
  const origin = globalThis.__DSH_TRANSPORT__?.streamBaseUrl
  if (typeof origin !== 'string' || origin === '') return relative
  try { return new URL(relative, origin).href } catch { return relative }
}
/* Cheap file-change check for open preview tabs: the Host stats the file, compares mtime/size/hash
   with the previous snapshot and answers `changed` plus the new baseline snapshot (null = gone). A
   null previousSnapshot goes as an explicit { gone: true } marker so a re-created file reports
   `changed`; the baseline rides in the POST body (not the query) so many tabs never build a giant
   URL. NOTE: a MISSING file is NOT an error — the Host answers 200 with { exists: false, snapshot: null }. */
export function checkFileChange(workspaceId, path, previousSnapshot, signal) {
  let previous
  if (previousSnapshot === null) previous = { gone: true }
  else if (previousSnapshot !== undefined) {
    /* The Host's mtime+size fast path is TTL-bounded: carrying the check timestamp lets it force a hash after the TTL so a same-size rewrite with preserved mtime is still detected. */
    previous = {
      mtimeMs: previousSnapshot.mtimeMs,
      size: previousSnapshot.size,
      hash: previousSnapshot.hash,
      checkedAt: previousSnapshot.checkedAt,
    }
  }
  return request(ROUTES.file, { method: 'POST', query: { workspaceId, path, check: '1' }, body: { previous }, signal })
}
/* Version-control status of one workspace (git / svn, read-only). Degradations arrive as a 200 with
   an `error` field inside the payload, so the caller keeps its last good result and only the request
   fence itself can throw; `refresh` bypasses the Host's short payload TTL. */
export function fetchVcsStatus(workspaceId, options, signal) {
  return request(ROUTES.vcs, {
    query: {
      workspaceId,
      refresh: options?.refresh === true ? '1' : undefined,
      ignored: options?.includeIgnored === true ? '1' : undefined,
    },
    timeoutMs: VCS_STATUS_TIMEOUT_MS,
    signal,
    decode: (payload) => (Array.isArray(payload?.entries) ? payload : undefined),
  })
}
/* Base-revision text of one file, for the editor's change gutter. Like /vcs, every degradation (a
   new file, a binary, an oversized file, a missing CLI) rides the payload's `reason` field on a 200;
   only the request fence itself can throw. */
export function fetchVcsBase(workspaceId, path, encoding, signal) {
  return request(ROUTES.vcsBase, {
    query: { workspaceId, path, encoding: encoding === undefined || encoding === null ? undefined : encoding },
    timeoutMs: VCS_STATUS_TIMEOUT_MS,
    signal,
  })
}
export function putFile(workspaceId, path, content, revision, signal, encoding) {
  return request(ROUTES.file, {
    method: 'PUT',
    query: { workspaceId, path, encoding: encoding === undefined || encoding === null ? undefined : encoding },
    body: content,
    contentType: 'text/plain; charset=utf-8',
    headers: revision === undefined || revision === null ? undefined : { 'if-match': String(revision) },
    signal,
  })
}

/* ---- mind-map document API ----
   The 导图 view is backed by a persisted per-root-session document the Host reverse-parses from the
   full session logs; the client only re-syncs and persists structural changes. */
function mindmapRequest(route, options) {
  const { method = 'GET', body, signal, timeoutMs, query } = options ?? {}
  /* The regenerate/summarize endpoints run a synchronous LLM call on the Host, so they get MINDMAP_LLM_TIMEOUT_MS instead of the generic REQUEST_TIMEOUT_MS. The doc read and the sync reconcile the WHOLE family (seconds on large maps) and pass their own explicit timeoutMs. */
  const effectiveTimeout = Number.isFinite(timeoutMs)
    ? timeoutMs
    : (MINDMAP_LLM_ROUTES.has(route.path) ? MINDMAP_LLM_TIMEOUT_MS : REQUEST_TIMEOUT_MS)
  return request(route, { method, body, signal, timeoutMs: effectiveTimeout, query })
}
export const fetchMindmapDoc = (sessionId, signal) => mindmapRequest(ROUTES.mindmapDoc, { query: { sessionId }, timeoutMs: MINDMAP_LOAD_TIMEOUT_MS, signal })
export const writeMindmapDoc = (sessionId, doc, signal, prevSessionId) => mindmapRequest(ROUTES.mindmapDoc, {
  method: 'POST',
  query: { sessionId },
  body: prevSessionId === undefined || prevSessionId === null
    ? { sessionId: String(sessionId), doc }
    : { sessionId: String(sessionId), doc, prevSessionId: String(prevSessionId) },
  signal,
})
export const syncMindmapDoc = (sessionId, liveSessionIds, signal, summaryConfig) => {
  const ids = Array.isArray(liveSessionIds) ? liveSessionIds.map(String) : []
  const body = ids.length > 0
    ? { sessionId: String(sessionId), liveSessionIds: ids }
    : { sessionId: String(sessionId) }
  /* AI-summary config ({ mode:'session' } or { provider, model } + advisory length); absent = feature off. The Host enqueues generation as a side effect of this sync. */
  if (summaryConfig !== null && summaryConfig !== undefined) body.summaryModel = summaryConfig
  return mindmapRequest(ROUTES.mindmapSync, { method: 'POST', body, signal, timeoutMs: MINDMAP_SYNC_TIMEOUT_MS })
}
/* Configured models for the AI-summary picker, cached briefly. */
let mindmapModelsCache = null // { at, payload }
let mindmapModelsRequest = null // in-flight promise (dedup concurrent opens)
/* The shared request is deliberately not bound to any single caller's signal, so one caller's abort cannot kill the promise every concurrent opener waits on. */
export const fetchMindmapModels = () => {
  if (mindmapModelsCache !== null && mindmapModelsCache.at + MINDMAP_MODELS_CACHE_MS > Date.now()) {
    return Promise.resolve(mindmapModelsCache.payload)
  }
  if (mindmapModelsRequest !== null) return mindmapModelsRequest
  mindmapModelsRequest = mindmapRequest(ROUTES.mindmapModels, { method: 'GET' }).then((payload) => {
    /* Stamp the cache when the fetch completes so a slow request does not shorten the 60 s window. */
    mindmapModelsCache = { at: Date.now(), payload }
    return payload
  }).finally(() => {
    mindmapModelsRequest = null
  })
  return mindmapModelsRequest
}
/* Music workshop: one AI compose call plus the score files the panel saves under the workspace
   music directory. The compose request is long (a model call), the file requests are ordinary JSON. */
export const composeMusicRequest = (workspaceId, payload, signal) => request(ROUTES.musicCompose, {
  method: 'POST',
  query: { workspaceId },
  body: payload,
  signal,
  timeoutMs: MUSIC_LLM_TIMEOUT_MS,
  decode: (value) => (value !== null && typeof value === 'object' && value.doc !== null && typeof value.doc === 'object' ? value : undefined),
})
export const saveMusicRequest = (workspaceId, payload, signal) => request(ROUTES.musicSave, {
  method: 'POST',
  query: { workspaceId },
  body: payload,
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && typeof value.path === 'string' && value.doc !== null && typeof value.doc === 'object' ? value : undefined),
})
export const loadMusicRequest = (workspaceId, path, signal) => request(ROUTES.musicLoad, {
  method: 'POST',
  query: { workspaceId },
  body: { path },
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && value.doc !== null && typeof value.doc === 'object' ? value : undefined),
})
export const musicSchemaRequest = (signal) => request(ROUTES.musicSchema, {
  method: 'GET',
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && Number.isSafeInteger(value.version) ? value : undefined),
})
export const musicSampleManifestRequest = (signal) => request(ROUTES.musicSampleManifest, {
  method: 'GET',
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && value.instruments !== null && typeof value.instruments === 'object' ? value : undefined),
})
export const musicSampleFileRequest = (name, signal) => request(ROUTES.musicSampleFile, {
  binary: true,
  method: 'GET',
  query: { name },
  signal,
  timeoutMs: 30_000,
})
export const listMusicRequest = (workspaceId, dir, signal) => request(ROUTES.musicList, {
  method: 'GET',
  query: { workspaceId, dir: dir === undefined || dir === null || dir === '' ? undefined : dir },
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && typeof value.dir === 'string' && Array.isArray(value.files) ? value : undefined),
})
/* Export: the panel hands over one already-encoded file (WAV / MIDI / score JSON). The body is
   raw bytes, so the JSON `content-type` branch of request() is bypassed on purpose; `overwrite`
   only goes out after the dialog saw the Host's 409 for an existing file. */
export const exportMusicFileRequest = (workspaceId, payload, signal) => request(ROUTES.musicExport, {
  method: 'POST',
  query: {
    workspaceId,
    dir: payload.dir,
    name: payload.name,
    format: payload.format,
    overwrite: payload.overwrite === true ? '1' : undefined,
  },
  body: payload.bytes,
  contentType: 'application/octet-stream',
  timeoutMs: 90_000,
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && typeof value.path === 'string' ? value : undefined),
})
/* Session-scoped piece history: only metadata comes back in the list; the selected doc is read
   from the item route so a 20-entry history never ships every score to the client at once. */
export const listMusicCacheRequest = (session, signal) => request(ROUTES.musicCache, {
  method: 'GET',
  query: { session },
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && Array.isArray(value.entries) ? value : undefined),
})
export const readMusicCacheRequest = (session, id, signal) => request(ROUTES.musicCacheItem, {
  method: 'GET',
  query: { id, session },
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && value.entry !== null && typeof value.entry === 'object' && value.entry.doc !== null && typeof value.entry.doc === 'object' ? value : undefined),
})
export const saveMusicCacheRequest = (session, entry, signal) => request(ROUTES.musicCache, {
  method: 'PUT',
  body: { entry, session },
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && value.entry !== null && typeof value.entry === 'object' ? value : undefined),
})
/* ---- music workshop chat collaboration (session-keyed, never workspace files) ---- */

/** Register or refresh this workshop tab so the session's chat tools can reach it. */
export const registerMusicCollabRequest = (payload, signal) => request(ROUTES.musicCollab, {
  method: 'POST',
  body: payload,
  timeoutMs: 10_000,
  signal,
})
/** Drop the registration when the tab closes. */
export const dropMusicCollabRequest = (session, tab, signal) => request(ROUTES.musicCollab, {
  method: 'DELETE',
  query: { session, tab },
  timeoutMs: 10_000,
  signal,
})
/** Poll the one pending patch; callers treat a null patch as "nothing to do". */
export const musicCollabPatchRequest = (session, tab, signal) => request(ROUTES.musicCollabPatch, {
  query: { session, tab },
  timeoutMs: 10_000,
  signal,
})
/** Report what the page did with a patch. */
export const ackMusicCollabPatchRequest = (payload, session, tab, signal) => request(ROUTES.musicCollabAck, {
  method: 'POST',
  body: payload,
  query: { session, tab },
  timeoutMs: 10_000,
  signal,
})
/* ---- music workshop chat auto-generation jobs (session-keyed, never workspace files) ---- */

/** Create the one generation job for a session (the page does not call this; the tool does on the Host). */
export const createMusicJobRequest = (payload, signal) => request(ROUTES.musicJobs, {
  method: 'POST',
  body: payload,
  timeoutMs: 10_000,
  signal,
})
/** The page's poll: claim a pending job, or read back `{ job: null }` / `{ busy: true }`. */
export const pollMusicJobRequest = (session, signal) => request(ROUTES.musicJobs, {
  query: { session },
  timeoutMs: 10_000,
  signal,
})
/** Report the final compose/save/export result so the waiting tool call can return. */
export const ackMusicJobRequest = (payload, signal) => request(ROUTES.musicJobsAck, {
  method: 'POST',
  body: payload,
  timeoutMs: 10_000,
  signal,
})

function workshopActivationPayload(value) {
  if (value === null || typeof value !== 'object' || typeof value.sessionId !== 'string') return undefined
  const flags = (map) => {
    if (map === null || typeof map !== 'object') return undefined
    const out = {}
    for (const capability of ['comfyui', 'music']) {
      if (typeof map[capability] !== 'boolean') return undefined
      out[capability] = map[capability]
    }
    return out
  }
  const capabilities = flags(value.capabilities)
  const effective = flags(value.effective)
  const available = flags(value.available)
  if (capabilities === undefined || effective === undefined || available === undefined) return undefined
  return { sessionId: value.sessionId, capabilities, effective, available }
}

/** Read which workshop capabilities this session's model can currently see. */
export const workshopActivationRequest = (sessionId, signal) => request(ROUTES.workshopActivation, {
  query: { session: sessionId },
  timeoutMs: 10_000,
  signal,
  decode: workshopActivationPayload,
})
/** Explicitly expose or hide one workshop capability for this session only. */
export const setWorkshopActivationRequest = (sessionId, capability, enabled, signal) => request(ROUTES.workshopActivation, {
  method: 'PUT',
  body: { session: sessionId, capability, enabled },
  timeoutMs: 10_000,
  signal,
  decode: workshopActivationPayload,
})

export const deleteMusicCacheRequest = (session, id, signal) => request(ROUTES.musicCacheItem, {
  method: 'DELETE',
  query: { id, session },
  signal,
  decode: (value) => (value !== null && typeof value === 'object' && typeof value.deleted === 'boolean' ? value : undefined),
})
/* Right-click → 重新生成摘要: the Host runs the LLM call synchronously and persists the new summary; the client applies it optimistically. */
export const regenerateMindmapSummary = (sessionId, seq, config, signal) => mindmapRequest(ROUTES.mindmapRegenerate, {
  method: 'POST',
  body: {
    sessionId: String(sessionId),
    seq: Number(seq),
    config: config === null || config === undefined ? null : config,
  },
  signal,
})
/* Toolbar → 重新生成全部摘要: the Host force-enqueues every turn of the doc; the per-card status arrives via the sync response's `summarizing`. */
export const regenerateAllMindmapSummaries = (sessionId, config, signal) => mindmapRequest(ROUTES.mindmapRegenerateAll, {
  method: 'POST',
  body: {
    sessionId: String(sessionId),
    config: config === null || config === undefined ? null : config,
  },
  signal,
})
/* Toolbar → 重新生成所有会话总结: the Host parks every session's summary in its pending set (topping up the MISSING card summaries a session summary depends on; existing card summaries are never recalculated) and answers immediately — the per-session status arrives via the sync response's `sessionSummarizing`. Enqueue only, so this is NOT one of the long-timeout LLM endpoints. */
export const regenerateAllSessionSummaries = (sessionId, config, signal) => mindmapRequest(ROUTES.mindmapRegenerateSessions, {
  method: 'POST',
  body: {
    sessionId: String(sessionId),
    config: config === null || config === undefined ? null : config,
  },
  signal,
})
/* 右键会话头 → 总结当前会话: the Host summarizes the session from its card summaries only; missing ones are generated first (status 'waiting'). */
export const summarizeMindmapSession = (sessionId, config, signal) => mindmapRequest(ROUTES.mindmapSummarize, {
  method: 'POST',
  body: {
    sessionId: String(sessionId),
    config: config === null || config === undefined ? null : config,
  },
  signal,
})
export const fetchMindmapDocIndex = signal => mindmapRequest(ROUTES.mindmapIndex, { method: 'GET', signal })
export const deleteMindmapDoc = (sessionId, signal) => mindmapRequest(ROUTES.mindmapDoc, { method: 'DELETE', query: { sessionId }, signal })
/* Rename only the map's own title (doc.rootTitle) on the Host — a targeted update instead of a GET-then-POST round trip that could clobber a concurrent sync. */
export const renameMindmapDoc = (sessionId, title, signal) => mindmapRequest(ROUTES.mindmapRename, {
  method: 'POST',
  body: { sessionId: String(sessionId), title },
  signal,
})
/* A forked branch inherits the source session's durable pending queue: the parent's next submitted
   message enters its inbox BEFORE the turn/start the fork cut extends to, while its claim lands AFTER
   the cut — so the child would claim it ahead of the user's own first input. The Host drops the fresh
   (idle) fork child's pending inbox right after the fork; the caller treats a failure as
   best-effort (the leaked message would then run as the branch's first turn). */
export const clearMindmapForkQueue = (sessionId, signal) => mindmapRequest(ROUTES.mindmapForkCleanup, {
  method: 'POST',
  body: { sessionId: String(sessionId) },
  signal,
})

/* ---- Draft (staging) file access ----
   Editing content lives in a draft file outside the workspace, never in the source file. The draft JSON
   carries { path, encoding, lineEnding, bom, baseText, baseRevision, draft, owner, generation } so a
   refresh restores the whole session without localStorage; the Host's generation fence rejects stale writes. */
export function readDraft(workspaceId, path, signal, owner) {
  return request(ROUTES.draft, { query: { workspaceId, path, owner: owner === undefined || owner === null ? undefined : owner }, signal })
}
export function writeDraft(workspaceId, path, payload, signal, options) {
  return request(ROUTES.draft, {
    method: 'PUT',
    query: {
      workspaceId,
      path,
      owner: payload.owner === undefined || payload.owner === null ? undefined : payload.owner,
      generation: payload.generation === undefined || payload.generation === null ? undefined : payload.generation,
    },
    body: { ...payload, path },
    signal,
    /* The page-hide flush asks for `keepalive`, whose tiny body budget the draft envelope fits. */
    keepalive: options?.keepalive === true,
  })
}
export function deleteDraft(workspaceId, path, signal, owner, generation) {
  return request(ROUTES.draft, {
    method: 'DELETE',
    query: {
      workspaceId,
      path,
      owner: owner === undefined || owner === null ? undefined : owner,
      generation: generation === undefined || generation === null ? undefined : generation,
    },
    signal,
  })
}
export function requestDraftTree(workspaceId, payload, signal) {
  return request(ROUTES.draftTree, { method: 'POST', query: { workspaceId }, body: payload, signal })
}

export function uploadExternalFile(bytes, name, signal, encoding) {
  return request(ROUTES.externalFile, {
    method: 'POST',
    query: {
      name: typeof name === 'string' && name !== '' ? name : undefined,
      encoding: encoding === undefined || encoding === null ? undefined : encoding,
    },
    body: bytes,
    contentType: 'application/octet-stream',
    signal,
  })
}
export function renderContext(sessionId, context, signal) {
  return request(ROUTES.context, {
    method: 'POST',
    body: { ...context, sessionId: String(sessionId) },
    signal,
    decode: (payload, status) => {
      if (typeof payload?.text !== 'string') {
        throw new WorkspaceApiError('invalid-response', apiErrorMessage(undefined, undefined, 'error.invalid-response.context-text'), status)
      }
      return payload.text
    },
  })
}
function mutateEntry(method, workspaceId, path, payload, signal) {
  return request(ROUTES.entry, { method, query: { workspaceId, path }, body: payload, signal })
}
export const createWorkspaceEntry = (workspaceId, path, kind, name, signal) => mutateEntry('POST', workspaceId, path, { kind, name }, signal)
export const renameWorkspaceEntry = (workspaceId, path, name, signal) => mutateEntry('PATCH', workspaceId, path, { name }, signal)
export function requestSearch(workspaceId, query, caseSensitive, nameOnly, signal) {
  return request(ROUTES.search, {
    query: { workspaceId, q: query, caseSensitive: caseSensitive ? 'true' : 'false', nameOnly: nameOnly ? 'true' : 'false' },
    signal,
  })
}
export function revealInExplorer(workspaceId, path, signal) {
  return request(ROUTES.reveal, { method: 'POST', query: { workspaceId, path }, signal })
}
/* Hand one workspace file to the operating system's default program (the default browser for .html, the file
   association otherwise). The PAGE cannot do this itself: an http(s) origin may not navigate to file://, and
   the Desktop shell forwards only http(s) to the system browser — so the path travels through the Host and the
   browser ends up with the file's own URL and natively-resolved relative resources. */
export function openFileExternal(workspaceId, path, signal) {
  return request(ROUTES.open, {
    method: 'POST',
    query: { workspaceId, path },
    signal,
    decode: (payload) => (payload?.opened === true ? payload : undefined),
  })
}
/* Plugin self-update: the Host compares the installed version against the GitHub main branch and, on download, swaps its own install directory — the running code stays the old copy until dsh is restarted. force=1 bypasses the Host's check cache. */
export function checkUpdate(signal, force) {
  return request(ROUTES.updateCheck, {
    query: force === true ? { force: '1' } : undefined,
    timeoutMs: UPDATE_CHECK_TIMEOUT_MS,
    signal,
    decode: (payload) => (typeof payload?.enabled === 'boolean' ? payload : undefined),
  })
}
/* Locally answered update facts (Host reads the installed package.json, no network): the settings panel calls this on mount so 「当前版本」 is visible before any check, and so the install-mode note can be shown up front. A Host build without this route answers 404 — the caller treats it as «version unknown» and keeps working. */
export function fetchInstalledUpdateInfo(signal) {
  return request(ROUTES.updateInstalled, {
    timeoutMs: UPDATE_CHECK_TIMEOUT_MS,
    signal,
    decode: (payload) => (typeof payload?.enabled === 'boolean' ? payload : undefined),
  })
}
export function downloadUpdate(version, signal) {
  return request(ROUTES.updateDownload, { method: 'POST', body: { version }, timeoutMs: UPDATE_DOWNLOAD_TIMEOUT_MS, signal })
}
/* Token usage statistics (设置 → 工作区设置 → Token 统计): from/to are concrete epoch-ms bounds resolved client-side (standard week/month presets or custom dates); archived=false excludes archived sessions on the Host. The first-ever scan walks every session log, so it gets a long timeout. */
export function fetchTokenStats(from, to, archived, signal) {
  return request(ROUTES.tokenStats, {
    query: { from: String(Math.trunc(from)), to: String(Math.trunc(to)), archived: archived === false ? '0' : '1' },
    timeoutMs: TOKEN_STATS_TIMEOUT_MS,
    signal,
  })
}
export function requestFsOperation(workspaceId, payload, signal) {
  return request(ROUTES.fs, { method: 'POST', query: { workspaceId }, body: payload, signal })
}

/* ---- Executable-file runner (see host/run.js for the safety model) ----
   The PLAN describes what would run — resolved interpreter, argv and cwd — computed without executing
   anything, so the console can show the real command before the first click (and say "no interpreter" up
   front instead of failing a run). START/STOP drive one process; STATUS returns the output slice past
   `offset`, which is also how a refreshed page re-attaches to a live run. */
function runRequest(route, options, signal) {
  const { method = 'GET', body, timeoutMs = REQUEST_TIMEOUT_MS, query } = options ?? {}
  return request(route, { method, body, signal, timeoutMs, query })
}
export function fetchRunPlan(workspaceId, path, refresh, signal) {
  return runRequest(ROUTES.runPlan, { query: { workspaceId, path, refresh: refresh === true ? '1' : undefined } }, signal)
}
export function startRunRequest(workspaceId, path, args, signal) {
  return runRequest(ROUTES.run, { method: 'POST', query: { workspaceId, path }, body: { args: String(args ?? '') } }, signal)
}
export function fetchRunStatus(workspaceId, path, offset, runId, signal) {
  return runRequest(ROUTES.runStatus, {
    query: {
      workspaceId,
      path: typeof path === 'string' && path !== '' ? path : undefined,
      runId: typeof runId === 'string' && runId !== '' ? runId : undefined,
      offset: String(Number.isFinite(offset) ? Math.max(0, Math.trunc(offset)) : 0),
    },
    timeoutMs: RUN_STATUS_TIMEOUT_MS,
  }, signal)
}
export function stopRunRequest(runId, signal) {
  return runRequest(ROUTES.runStop, { method: 'POST', body: { runId: String(runId) } }, signal)
}
export function fetchRunPolicy(workspaceId, signal) {
  /* Optional: only `trusted` is workspace-scoped, so the settings page reads the global maps
     (per-extension + per-file interpreters) without a workspace context. */
  return runRequest(ROUTES.runPolicy, {
    query: workspaceId === null || workspaceId === undefined || String(workspaceId) === '' ? undefined : { workspaceId: String(workspaceId) },
  }, signal)
}
export function setRunPolicy(workspaceId, payload, signal) {
  return runRequest(ROUTES.runPolicy, {
    method: 'POST',
    query: workspaceId === null || workspaceId === undefined || String(workspaceId) === '' ? undefined : { workspaceId: String(workspaceId) },
    body: payload,
  }, signal)
}
/** The per-extension resolution table behind the settings page (what each suffix resolves to now). */
export function fetchRunInterpreters(refresh, signal) {
  return runRequest(ROUTES.runInterpreters, { query: refresh === true ? { refresh: '1' } : undefined }, signal)
}
/** One-shot `<path> --version` probe: the dialogs' 「测试」 button. Never runs a `.exe`/`.com`. */
export function probeRunInterpreter(path, family, signal) {
  return runRequest(ROUTES.runProbe, {
    method: 'POST',
    body: { path: String(path ?? ''), family: String(family ?? '') },
    timeoutMs: RUN_PROBE_REQUEST_TIMEOUT_MS,
  }, signal)
}
/* Workspace collections: one plugin-level store (no workspaceId — a collection spans workspaces).
   GET answers the whole store; PUT merges one patch into it and answers the merged store, so the
   client never has to rebase a whole-document write. */
export function fetchCollections(signal) {
  return runRequest(ROUTES.collections, { method: 'GET' }, signal)
}
export function patchCollections(patch, signal) {
  return runRequest(ROUTES.collections, { method: 'PUT', body: patch }, signal)
}

/* ---- Console-command file permissions -------------------------------------------------------
   The Host owns grants, history, pending requests and the settings card's config. These helpers only
   carry the wire shapes; the client store polls pending/snapshot and never persists permissions. */
function permissionRequest(route, options, signal) {
  /* `query` must ride through: the snapshot endpoint is keyed by sessionId, and dropping it makes
     the Host answer 400 "缺少查询参数 sessionId". */
  const { method = 'GET', body, query } = options ?? {}
  return request(route, { method, body, query, timeoutMs: PERMISSIONS_REQUEST_TIMEOUT_MS, signal })
}
export function fetchPermissionSnapshot(sessionId, signal) {
  return permissionRequest(ROUTES.permissions, {
    query: { sessionId: String(sessionId ?? '') },
  }, signal).then(payload => (typeof payload?.scope?.key === 'string' ? payload : undefined))
}
export function fetchPendingPermissions(signal) {
  return permissionRequest(ROUTES.permissionsPending, undefined, signal)
    .then(payload => (Array.isArray(payload?.requests) ? payload : undefined))
}
export function fetchPermissionConfig(signal) {
  return permissionRequest(ROUTES.permissionsConfig, undefined, signal)
    .then(payload => (payload?.settings !== null && typeof payload?.settings === 'object' ? payload : undefined))
}
export function savePermissionConfig(payload, signal) {
  return permissionRequest(ROUTES.permissionsConfig, { method: 'POST', body: payload }, signal)
    .then(value => (value?.settings !== null && typeof value?.settings === 'object' ? value : undefined))
}
export function postPermissionAction(payload, signal) {
  return permissionRequest(ROUTES.permissions, { method: 'POST', body: payload }, signal)
}
export function clearPermissionAiCache(signal) {
  return permissionRequest(ROUTES.permissionsAiCache, { method: 'DELETE' }, signal)
}
