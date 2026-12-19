/**
 * ComfyUI runtime assembled for workspace-studio.
 *
 * Tools, HTTP routes and the media capability route all share this one runtime. The old
 * dsh-comfyui entry assembled a similar object at plugin scope; here it is an explicitly owned
 * service so the workspace plugin can initialize it once and dispose its progress socket with
 * the rest of the fiber.
 */
import { isAbsolute } from 'node:path'
import { ComfyUIClient, CLIENT_ID, collectMedia, hasMedia } from './comfyui.js'
import { ComfyUIStore } from './store.js'
import { QueueTracker } from './queue.js'
import { convertGraphToApi, flattenDynamicCombos } from './convert.js'
import { analyzeGraph } from './analyze.js'
import { flattenSubgraphs } from './subgraphs.js'
import { ProgressTracker } from './progress.js'
import { analyzeWorkflowParameters, applyWorkflowParameters } from './params.js'
import { createWorkflowSkillPacks } from './skillpack.js'
import { createHostHint, detectLanOrigin } from './host-hint.js'
import { createMediaSigner, COMFY_MEDIA_PATH } from './media.js'
import {
  mergeComfyConfig,
  readComfyOverrides,
  redactedComfyConfig,
  resolveComfyBaseConfig,
  sanitizeComfyOverrides,
  writeComfyOverrides,
} from './config.js'
import { migrateLegacyComfyData } from './migrate.js'

const OBJECT_INFO_TTL_MS = 60_000

async function resolveApiKey(ctx, envName) {
  const credentials = ctx.get('credentials')
  if (credentials !== undefined) {
    try {
      const resolved = await credentials.resolve(envName)
      if (resolved !== undefined) return resolved.value
    } catch {
      // Fall through to the process environment.
    }
  }
  return process.env[envName]
}

function progressUrl(baseUrl) {
  return baseUrl
    .replace(/^http:/, 'ws:')
    .replace(/^https:/, 'wss:')
    .replace(/\/$/, '')
    + `/ws?clientId=${CLIENT_ID}`
}

export async function createComfyUIService(ctx, deployment) {
  const baseConfig = resolveComfyBaseConfig(deployment)
  const store = new ComfyUIStore(baseConfig.dataDir, baseConfig.maxAssets)
  const tracker = new QueueTracker({
    load: () => store.loadTracked(),
    save: state => store.saveTracked(state),
  })
  const progress = new ProgressTracker()
  const hostHint = createHostHint()
  let current = { ...baseConfig }
  let overrides = {}
  let attachedUrl = ''
  let objectInfoCache
  let signer
  let skillPacks
  let disposed = false

  skillPacks = createWorkflowSkillPacks({
    skillsRoot: () => {
      const configured = typeof current.skillsDir === 'string' ? current.skillsDir.trim() : ''
      return configured !== '' && isAbsolute(configured) ? configured : store.skillsRoot
    },
    getWorkflow: id => store.getWorkflow(id),
    updateWorkflowSkill: (id, patch) => store.updateWorkflowSkill(id, patch),
  })

  const objectInfoCached = async (client) => {
    const now = Date.now()
    if (objectInfoCache !== undefined && now - objectInfoCache.ts < OBJECT_INFO_TTL_MS) {
      return objectInfoCache.value
    }
    try {
      const value = await client.objectInfo()
      objectInfoCache = { ts: now, value }
      return value
    } catch {
      return undefined
    }
  }

  const hostOrigin = () => {
    const explicit = typeof current.mediaHost === 'string' ? current.mediaHost.trim().replace(/\/+$/, '') : ''
    if (explicit !== '') return explicit
    const hinted = hostHint.origin()
    if (hinted !== undefined) return hinted
    const ws = ctx.get('webServer')
    if (ws === undefined || ws.port === undefined) return undefined
    /* The browser's last authenticated request origin wins above. With no hint, respect the
       server's actual bind address: loopback stays loopback, a wildcard bind advertises the LAN
       address, and a specific host/port uses that. */
    if (ws.host === undefined || ws.host === '0.0.0.0' || ws.host === '::') {
      const lan = detectLanOrigin(ws.port)
      return lan ?? `http://127.0.0.1:${ws.port}`
    }
    return `http://${ws.host}:${ws.port}`
  }

  const mediaUrl = (ref) => {
    if (signer === undefined) return undefined
    const base = hostOrigin()
    if (base === undefined) return undefined
    return signer.mediaUrl(ref, base)
  }

  const runtime = {
    getConfig: () => current,
    getApiKey: () => resolveApiKey(ctx, current.apiKeyEnv),
    createClient: apiKey => new ComfyUIClient(current.baseUrl, apiKey, current.connectTimeoutMs, current.maxMediaBytes),
    hostHint,
    get mediaBase() { return hostOrigin() },
    proxyBase: () => hostOrigin(),
    mediaUrl,
    readMediaToken: token => signer?.readMediaToken(token),
    readExportToken: token => signer?.readExportToken(token),
    settingsWritable: () => true,
    redactedConfig: async () => redactedComfyConfig(current, (await resolveApiKey(ctx, current.apiKeyEnv)) !== undefined, skillPacks.root),
    updateConfig: async (patch) => {
      try {
        const clean = sanitizeComfyOverrides(patch, { strict: true })
        const nextOverrides = { ...overrides, ...clean }
        await writeComfyOverrides(current.dataDir, nextOverrides)
        overrides = nextOverrides
        current = mergeComfyConfig(baseConfig, overrides)
        objectInfoCache = undefined
        if (!disposed) {
          const url = progressUrl(current.baseUrl)
          if (url !== attachedUrl) {
            attachedUrl = url
            progress.dispose()
            progress.attach(url)
          }
        }
        return { ok: true }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    queue: async (workflow, meta) => {
      const client = runtime.createClient(await resolveApiKey(ctx, current.apiKeyEnv))
      let prompt = flattenDynamicCombos(workflow)
      if (meta.parameters !== undefined && meta.parameters.length > 0) {
        const objectInfo = await objectInfoCached(client)
        const slots = await store.loadSlots()
        const loaded = slots.filter(slot => slot !== null)
        prompt = applyWorkflowParameters(prompt, meta.parameters, meta.values ?? {}, objectInfo, await store.loadMediaSizes(), loaded)
      }
      const extraData = {}
      if (meta.workflowId !== undefined && meta.workflowId !== null && meta.workflowName !== null) {
        extraData.extra_pnginfo = { workflow: { id: meta.workflowId, name: meta.workflowName } }
      }
      const promptId = await client.queuePrompt(prompt, { extraData })
      tracker.track({ promptId, ts: new Date().toISOString(), workflowName: meta.workflowName, source: meta.source })
      return promptId
    },
    untrack: promptId => tracker.untrack(promptId),
    trackedRuns: () => tracker.list(),
    queueProgress: promptId => progress.get(promptId),
    listWorkflows: () => store.listWorkflows(),
    getWorkflow: id => store.getWorkflow(id),
    saveWorkflow: input => store.saveWorkflow(input),
    refreshVoiceLibrary: async () => {
      const client = runtime.createClient(await resolveApiKey(ctx, current.apiKeyEnv))
      return client.getOk('/api/tts-audio-suite/voice-library?refresh=1', 20_000)
    },
    deleteWorkflow: id => store.deleteWorkflow(id),
    skillPacks,
    listMediaSizes: () => store.loadMediaSizes(),
    saveMediaSize: (name, size) => store.saveMediaSize(name, size),
    lookupMediaHash: hash => store.lookupMediaHash(hash),
    saveMediaHash: (hash, name) => store.saveMediaHash(hash, name),
    loadSlots: () => store.loadSlots(),
    saveSlots: slots => store.saveSlots(slots),
    listAssets: () => store.listAssets(),
    deleteAsset: promptId => store.deleteAsset(promptId),
    /** Pull one completed ComfyUI job into the durable asset index. */
    ingestAsset: async (promptId) => {
      const existing = (await store.listAssets()).find(asset => asset.promptId === promptId)
      if (existing !== undefined)
        return { ok: true, asset: existing, existed: true }
      const client = runtime.createClient(await runtime.getApiKey())
      const entry = await client.getHistory(promptId)
      if (entry === undefined)
        return { ok: false, error: '未找到该任务的 ComfyUI 历史记录（可能已被清理）' }
      const completed = entry.status?.status_str === 'success' || entry.status?.completed === true || hasMedia(entry)
      if (!completed)
        return { ok: false, error: '任务尚未完成，完成后才能收录' }
      const media = collectMedia({ promptId, entry, maxItems: current.maxMediaItems, mediaUrl: ref => mediaUrl(ref) })
      if (media.length === 0)
        return { ok: false, error: '该任务没有可收录的媒体输出' }
      const run = tracker.get(promptId)
      const workflow = entry.prompt?.[3]?.extra_pnginfo?.workflow
      const workflowName = run?.workflowName ?? (typeof workflow?.name === 'string' ? workflow.name : undefined) ?? 'manual'
      const record = {
        promptId,
        ts: new Date().toISOString(),
        workflowName,
        source: run?.source ?? 'manual',
        media,
      }
      await store.appendAsset(record)
      tracker.untrack(promptId)
      return { ok: true, asset: record, existed: false }
    },
    sweep: async () => {
      const client = runtime.createClient(await resolveApiKey(ctx, current.apiKeyEnv))
      return tracker.sweep({
        client,
        store,
        maxItems: current.maxMediaItems,
        mediaUrl: ref => mediaUrl(ref),
      })
    },
    listComfyWorkflows: async () => {
      const client = runtime.createClient(await resolveApiKey(ctx, current.apiKeyEnv))
      const entries = await client.listUserData('workflows')
      const library = await store.listWorkflows()
      return entries
        .filter(entry => entry.type === 'file' && entry.name.endsWith('.json')
          && entry.name.split(/[\\/]/).every(segment => !segment.startsWith('.')))
        .map(entry => {
          const derived = library.filter(workflow => workflow.comfyuiFile === entry.name)
          return {
            name: entry.name,
            size: entry.size,
            modified: entry.modified,
            extracted: derived.length > 0,
            derived: derived.map(workflow => ({ libraryId: workflow.id, name: workflow.name })),
          }
        })
    },
    getComfyWorkflow: async (file) => {
      const client = runtime.createClient(await resolveApiKey(ctx, current.apiKeyEnv))
      return client.getUserDataFile(`workflows/${file}`)
    },
    analyzeComfyWorkflow: async (file) => {
      const client = runtime.createClient(await resolveApiKey(ctx, current.apiKeyEnv))
      const graph = await client.getUserDataFile(`workflows/${file}`)
      try {
        return analyzeGraph(flattenSubgraphs(graph))
      }
      catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    extractComfyWorkflow: async ({ file, mode }) => {
      const client = runtime.createClient(await resolveApiKey(ctx, current.apiKeyEnv))
      const [graph, objectInfo] = await Promise.all([
        client.getUserDataFile(`workflows/${file}`),
        client.objectInfo(),
      ])
      let flattened
      try {
        flattened = flattenSubgraphs(graph)
      }
      catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
      const analysis = analyzeGraph(flattened)
      if (!analysis.ok) return { ok: false, error: analysis.error }
      if (analysis.components.length === 0) {
        return { ok: false, error: '图里没有可执行的分量（所有节点都被绕过或悬空）' }
      }
      const base = file.replace(/\.json$/i, '').slice(0, 40)
      const groupLabel = component => component.groups.length > 0
        ? `（${component.groups.slice(0, 3).join('+')}）`
        : ''
      const jobs = []
      if (mode === 'all') {
        jobs.push({
          name: base,
          description: `从 ComfyUI 图工作流 ${file} 整体提取：${analysis.components.length} 个分量合成一个运行工作流。`,
          includeNodeIds: new Set(analysis.components.flatMap(component => component.nodeIds)),
        })
      } else if (mode === 'main') {
        const main = analysis.components[0]
        if (main === undefined) return { ok: false, error: '图里没有可提取的分量' }
        jobs.push({
          name: `${base} · 主流程`,
          description: `从 ComfyUI 图工作流 ${file} 提取主流程（${main.size} 节点）${groupLabel(main)}。`,
          includeNodeIds: new Set(main.nodeIds),
        })
      } else {
        for (const component of analysis.components) {
          jobs.push({
            name: `${base} · 分量${component.index}${groupLabel(component)}`,
            description: `从 ComfyUI 图工作流 ${file} 提取第 ${component.index} 个分量（${component.size} 节点）${groupLabel(component)}。`,
            includeNodeIds: new Set(component.nodeIds),
          })
        }
      }
      const saved = []
      const warnings = []
      for (const job of jobs) {
        const converted = convertGraphToApi(flattened, objectInfo, { includeNodeIds: job.includeNodeIds })
        if (!converted.ok) {
          // "按分量提取" treats each component independently. One broken
          // component (for example a dangling ImageScaleToTotalPixels input)
          // must not discard the usable flows beside it; keep it as a warning
          // and save the components that convert.
          if (mode === 'split') {
            warnings.push(`${job.name}：${converted.error}`)
            continue
          }
          return { ok: false, error: `${job.name}：${converted.error}` }
        }
        for (const warning of converted.warnings) warnings.push(`${job.name}：${warning}`)
        const hasOutput = Object.values(converted.workflow).some(node => {
          const def = objectInfo[node.class_type]
          return def?.output_node === true
        })
        if (!hasOutput) {
          warnings.push(`${job.name}：分量没有任何输出节点（ComfyUI 无法排队），已跳过`)
          continue
        }
        const parameters = analyzeWorkflowParameters(converted.workflow, objectInfo)
        const result = await store.saveWorkflow({
          name: job.name.slice(0, 80),
          description: job.description,
          workflow: converted.workflow,
          parameters,
          source: 'comfyui',
          comfyuiFile: file,
        })
        if (!result.ok) return result
        saved.push(result.workflow)
      }
      if (saved.length === 0) {
        return { ok: false, error: warnings.length > 0 ? warnings.join('；') : '没有可提取的分量：所有分量都无输出节点或被跳过' }
      }
      return { ok: true, saved, analysis, warnings }
    },
    exportUrl: (ids, filename) => {
      if (signer === undefined) return undefined
      const base = hostOrigin()
      if (base === undefined) return undefined
      return signer.exportUrl(ids, filename, base)
    },
  }

  const init = async () => {
    await migrateLegacyComfyData(baseConfig.dataDir).catch(error => {
      try { ctx.logger?.warn?.(`[workspace-studio] ComfyUI data migration failed: ${String(error)}`) } catch { /* no logger */ }
      return { migrated: false, reason: 'migration-failed' }
    })
    overrides = await readComfyOverrides(baseConfig.dataDir)
    current = mergeComfyConfig(baseConfig, overrides)
    await store.init()
    await tracker.init()
    signer = await createMediaSigner(baseConfig.dataDir)
    attachedUrl = progressUrl(current.baseUrl)
    if (!disposed) progress.attach(attachedUrl)
    return runtime
  }

  const dispose = () => {
    disposed = true
    progress.dispose()
  }

  return {
    runtime,
    init,
    dispose,
    dataDir: baseConfig.dataDir,
    mediaPath: COMFY_MEDIA_PATH,
  }
}
