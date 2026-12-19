/**
 * Effective ComfyUI configuration and its Host-side override store.
 *
 * The deployment defaults live in workspace-studio's Config schema. Values a user edits from the
 * settings page are persisted as a small JSON override beside the ComfyUI library, so the same
 * values apply to the Web page and the Desktop shell (localStorage is split by page origin) and a
 * save takes effect without restarting the plugin.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'

/* The local ComfyUI default is an external-server address, not this plugin's Host authority. The
   client never spells it: it receives the effective configuration from the Host. */
export const COMFYUI_DEFAULT_BASE_URL = 'http://127.0.0.1:8188'

export const COMFYUI_OVERRIDE_KEYS = Object.freeze([
  'baseUrl',
  'apiKeyEnv',
  'connectTimeoutMs',
  'timeoutMs',
  'pollIntervalMs',
  'maxMediaItems',
  'maxMediaBytes',
  'mediaHost',
  'comfyuiDirs',
  'skillsDir',
  'outputDir',
])

const BASE_DEFAULTS = Object.freeze({
  baseUrl: COMFYUI_DEFAULT_BASE_URL,
  apiKeyEnv: 'COMFYUI_API_KEY',
  connectTimeoutMs: 10_000,
  timeoutMs: 900_000,
  pollIntervalMs: 1_000,
  maxMediaItems: 12,
  maxMediaBytes: 64 * 1024 * 1024,
  maxAssets: 200,
  dataDir: '',
  skillsDir: '',
  mediaHost: '',
  outputDir: '',
  comfyuiDirs: [],
})

const RANGES = Object.freeze({
  connectTimeoutMs: [1_000, 60_000],
  timeoutMs: [5_000, 3_600_000],
  pollIntervalMs: [200, 10_000],
  maxMediaItems: [1, 50],
  maxMediaBytes: [64 * 1024, 512 * 1024 * 1024],
  maxAssets: [1, 10_000],
})

export function defaultComfyDataDir() {
  return join(homedir(), '.dsh-plugin', 'dsh-workspace-studio', 'comfyui')
}

function safeUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  try {
    const parsed = new URL(value.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    if (parsed.username !== '' || parsed.password !== '') return undefined
    return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`
  } catch {
    return undefined
  }
}

function boundedNumber(key, value) {
  const [min, max] = RANGES[key]
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? Math.round(value)
    : undefined
}

function stringList(value) {
  if (!Array.isArray(value)) return undefined
  const out = []
  for (const entry of value) {
    if (typeof entry !== 'string') return undefined
    const trimmed = entry.trim()
    if (trimmed !== '' && !out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

/** Resolve placement defaults from workspace-studio's Config; editable overrides are merged later. */
export function resolveComfyBaseConfig(raw) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const dataDir = typeof source.dataDir === 'string' && source.dataDir.trim() !== ''
    ? resolve(source.dataDir.trim())
    : defaultComfyDataDir()
  const base = {
    ...BASE_DEFAULTS,
    ...source,
    comfyuiDirs: Array.isArray(source.comfyuiDirs) ? source.comfyuiDirs.filter(entry => typeof entry === 'string') : [],
    dataDir,
    maxAssets: boundedNumber('maxAssets', source.maxAssets) ?? BASE_DEFAULTS.maxAssets,
  }
  base.baseUrl = safeUrl(base.baseUrl) ?? COMFYUI_DEFAULT_BASE_URL
  base.mediaHost = typeof base.mediaHost === 'string' ? base.mediaHost.trim() : ''
  base.apiKeyEnv = typeof base.apiKeyEnv === 'string' && base.apiKeyEnv.trim() !== '' ? base.apiKeyEnv.trim() : BASE_DEFAULTS.apiKeyEnv
  for (const key of Object.keys(RANGES)) {
    const value = boundedNumber(key, source[key])
    if (value !== undefined) base[key] = value
  }
  return base
}

/** Validate an override patch. Returns only the known editable fields. */
export function sanitizeComfyOverrides(input, { strict = false } = {}) {
  const out = {}
  const fail = (message) => {
    if (strict) throw new Error(message)
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    fail('ComfyUI 设置必须是对象')
    return out
  }
  for (const key of Object.keys(input)) {
    if (!COMFYUI_OVERRIDE_KEYS.includes(key)) {
      fail(`未知的 ComfyUI 设置项：${key}`)
      continue
    }
    const value = input[key]
    if (key === 'baseUrl') {
      const url = safeUrl(value)
      if (url === undefined) fail('ComfyUI 服务器地址必须是有效的 http(s) 地址')
      else out.baseUrl = url
      continue
    }
    if (key === 'apiKeyEnv') {
      if (typeof value !== 'string' || value.trim() === '' || value.length > 200) fail('API Key 环境变量名无效')
      else out.apiKeyEnv = value.trim()
      continue
    }
    if (key === 'mediaHost') {
      const text = typeof value === 'string' ? value.trim() : ''
      if (text === '') out.mediaHost = ''
      else {
        const url = safeUrl(text)
        if (url === undefined) fail('媒体访问地址必须是有效的 http(s) 地址')
        else out.mediaHost = url
      }
      continue
    }
    if (key === 'comfyuiDirs') {
      const list = stringList(value)
      if (list === undefined) fail('ComfyUI 目录列表无效')
      else out.comfyuiDirs = list
      continue
    }
    if (key === 'skillsDir' || key === 'outputDir') {
      const text = typeof value === 'string' ? value.trim() : ''
      if (text === '') out[key] = ''
      else if (!isAbsolute(text)) fail(key === 'skillsDir' ? '技能包目录必须是绝对路径' : '输出目录必须是绝对路径')
      else out[key] = resolve(text)
      continue
    }
    const number = boundedNumber(key, value)
    if (number === undefined) fail(`ComfyUI 配置 ${key} 超出允许范围`)
    else out[key] = number
  }
  return out
}

/** Merge placement defaults + saved user overrides. */
export function mergeComfyConfig(base, overrides) {
  return {
    ...base,
    ...overrides,
    dataDir: base.dataDir,
    maxAssets: base.maxAssets,
  }
}

/** Read overrides from disk; absent/corrupt files fall back to no overrides. */
export async function readComfyOverrides(dataDir) {
  const path = join(dataDir, 'settings.json')
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return {}
    throw error
  }
  try {
    return sanitizeComfyOverrides(JSON.parse(raw))
  } catch {
    return {}
  }
}

/** Atomically persist overrides. */
export async function writeComfyOverrides(dataDir, overrides) {
  const path = join(dataDir, 'settings.json')
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, `${JSON.stringify(overrides, null, 2)}\n`, 'utf8')
  await rename(temp, path)
}

/** The redacted view the browser is allowed to see. The API key value never leaves the Host. */
export function redactedComfyConfig(config, hasApiKey, skillsRoot) {
  return {
    baseUrl: config.baseUrl,
    apiKeyEnv: config.apiKeyEnv,
    hasApiKey,
    timeoutMs: config.timeoutMs,
    pollIntervalMs: config.pollIntervalMs,
    maxMediaItems: config.maxMediaItems,
    mediaHost: config.mediaHost,
    comfyuiDirs: config.comfyuiDirs,
    skillsDir: config.skillsDir,
    skillsRoot,
    outputDir: config.outputDir,
    writable: true,
  }
}

export { BASE_DEFAULTS as COMFYUI_BASE_DEFAULTS }
