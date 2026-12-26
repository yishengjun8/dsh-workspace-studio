/**
 * Explicit, per-session activation of the model-facing workshop capabilities.
 *
 * Nothing here registers tools or skills globally. A capability is mounted into one live
 * agent's scope only after the user turns it on for that session, and the small durable
 * store lets the same explicit choice survive a Host restart. Absence of a record means OFF:
 * installing the plugin, opening a workshop tab, or creating a new conversation exposes no
 * ComfyUI or music instructions/tools to the model.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { HttpError, isPlainObject } from './errors.js'
import { readJsonStrict, writeJsonAtomic } from './drafts.js'
import { quarantineFile } from './quarantine.js'
import { serializeWrite } from './write.js'

const STORE_VERSION = 1
const STORE_SUBDIR = 'workshops'
const STORE_FILE = 'activation.json'
const SESSION_MAX = 300
const SESSIONS_MAX = 500
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u
/** The only capabilities that can be exposed to a model through this store. */
export const WORKSHOP_CAPABILITIES = Object.freeze(['comfyui', 'music'])

function defaultStorePath() {
  return join(homedir(), '.dsh-plugin', 'dsh-workspace-studio', STORE_SUBDIR, STORE_FILE)
}

function normalizeSessionId(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text === '' || text.length > SESSION_MAX || CONTROL_CHARS_RE.test(text)) return ''
  return text
}

function sessionIdForRequest(value) {
  const id = normalizeSessionId(value)
  if (id === '') throw new HttpError(400, 'invalid-workshop-session', '会话 id 无效')
  return id
}

function normalizeCapability(value) {
  return typeof value === 'string' && WORKSHOP_CAPABILITIES.includes(value) ? value : ''
}

/**
 * Project a parsed store onto the current format. The file version and shape are exact;
 * individual unusable records are dropped so a hand edit cannot make the reader throw.
 * @returns {Map<string, {capabilities: Set<string>, updatedAt: number}> | null}
 */
export function normalizeWorkshopActivation(value) {
  if (!isPlainObject(value) || value.version !== STORE_VERSION || !Array.isArray(value.sessions)) return null
  const records = new Map()
  for (const entry of value.sessions) {
    if (!isPlainObject(entry)) continue
    const id = normalizeSessionId(entry.id)
    if (id === '' || records.has(id)) continue
    if (!Array.isArray(entry.capabilities)) continue
    const capabilities = new Set()
    for (const raw of entry.capabilities) {
      const capability = normalizeCapability(raw)
      if (capability !== '') capabilities.add(capability)
    }
    if (capabilities.size === 0) continue
    const updatedAt = Number.isFinite(entry.updatedAt) && entry.updatedAt > 0 ? entry.updatedAt : 0
    records.set(id, { capabilities, updatedAt })
    if (records.size >= SESSIONS_MAX) break
  }
  return records
}

function storeJson(records) {
  return {
    version: STORE_VERSION,
    sessions: [...records.entries()]
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt || a[0].localeCompare(b[0]))
      .slice(0, SESSIONS_MAX)
      .map(([id, record]) => ({
        id,
        capabilities: WORKSHOP_CAPABILITIES.filter(capability => record.capabilities.has(capability)),
        updatedAt: record.updatedAt,
      })),
  }
}

function stateOf(id, records, mounted, agent, available) {
  const record = records.get(id)
  const active = record?.capabilities ?? new Set()
  const effective = agent === undefined || mounted.get(id)?.agent !== agent
    ? new Set()
    : new Set(mounted.get(id).capabilities.keys())
  return {
    sessionId: id,
    capabilities: Object.fromEntries(WORKSHOP_CAPABILITIES.map(capability => [capability, active.has(capability)])),
    effective: Object.fromEntries(WORKSHOP_CAPABILITIES.map(capability => [capability, effective.has(capability)])),
    available: Object.fromEntries(WORKSHOP_CAPABILITIES.map(capability => [capability, available])),
  }
}

function disposerList(value) {
  if (typeof value === 'function') return [value]
  return Array.isArray(value) ? value.filter(item => typeof item === 'function') : []
}

function disposeAll(disposers) {
  for (const dispose of [...disposers].reverse()) {
    try { dispose() } catch { /* the owning scope may already be gone */ }
  }
}

/**
 * Create the workshop activation coordinator.
 *
 * @param options.storePath - durable record location (tests override it).
 * @param options.writeQueues - plugin-wide serialized write queues.
 * @param options.register - capability -> (agentCtx) => disposer | disposer[]; each call mounts only into that scope.
 * @param options.getAgent - session id -> live agent with its own `ctx.tools` / `ctx.skills`.
 * @param options.hasTools - whether the deployment's tools service is present.
 * @param options.now - clock, for deterministic tests.
 * @param options.logger - optional warning logger.
 */
export function createWorkshopActivation(options) {
  const storePath = options.storePath ?? defaultStorePath()
  const writeQueues = options.writeQueues ?? new Map()
  const register = options.register ?? {}
  const getAgent = options.getAgent ?? (() => undefined)
  const hasTools = options.hasTools ?? (() => true)
  const now = options.now ?? (() => Date.now())
  const logger = options.logger
  let records = new Map()
  let loaded = false
  /** session id -> { agent, capabilities: Map<capability, disposers[]> } */
  const mounted = new Map()
  let mutation = Promise.resolve()

  async function load() {
    if (loaded) return
    const read = await readJsonStrict(storePath)
    if (read.status === 'missing') {
      records = new Map()
    } else if (read.status !== 'ok') {
      await quarantineFile(storePath, 'not a readable workshop activation store', logger)
      records = new Map()
    } else {
      const normalized = normalizeWorkshopActivation(read.value)
      if (normalized === null) {
        await quarantineFile(storePath, 'not a current-format workshop activation store', logger)
        records = new Map()
      } else {
        records = normalized
      }
    }
    loaded = true
  }

  async function persist(next) {
    await serializeWrite(writeQueues, 'workshop-activation', async () => {
      await writeJsonAtomic(storePath, storeJson(next))
    })
  }

  function entryFor(agent) {
    let entry = mounted.get(agent.id)
    if (entry !== undefined && entry.agent !== agent) {
      /* A recreated session gets a fresh scope. The old registrations unwind with that old scope. */
      mounted.delete(agent.id)
      entry = undefined
    }
    if (entry === undefined) {
      entry = { agent, capabilities: new Map() }
      mounted.set(agent.id, entry)
    }
    return entry
  }

  function detach(agent, capability) {
    const entry = mounted.get(agent.id)
    if (entry === undefined || entry.agent !== agent) return
    const disposers = entry.capabilities.get(capability)
    if (disposers === undefined) return
    entry.capabilities.delete(capability)
    disposeAll(disposers)
    if (entry.capabilities.size === 0) mounted.delete(agent.id)
  }

  function attach(agent, capability) {
    const entry = entryFor(agent)
    if (entry.capabilities.has(capability)) return false
    const registerCapability = register[capability]
    if (typeof registerCapability !== 'function') {
      throw new HttpError(409, 'workshop-capability-unavailable', '该工坊的模型能力不可用')
    }
    let disposers
    try {
      disposers = disposerList(registerCapability(agent.ctx))
    } catch (error) {
      if (entry.capabilities.size === 0) mounted.delete(agent.id)
      throw error
    }
    entry.capabilities.set(capability, disposers)
    return true
  }

  function warn(message) {
    try { logger?.warn?.(message) } catch { /* logging must not change activation */ }
  }

  function applyAgent(agent) {
    const record = records.get(agent.id)
    if (record === undefined) return
    for (const capability of record.capabilities) {
      try {
        attach(agent, capability)
      } catch (error) {
        warn(`[workspace-studio] could not expose ${capability} to session ${agent.id}: ${String(error)}`)
      }
    }
  }

  function agentCreated(agent) {
    applyAgent(agent)
  }

  function agentDisposed(agent) {
    const entry = mounted.get(agent.id)
    if (entry !== undefined && entry.agent === agent) mounted.delete(agent.id)
  }

  function reconcile(agents) {
    for (const agent of Array.isArray(agents) ? agents : []) applyAgent(agent)
  }

  function state(sessionId) {
    const id = sessionIdForRequest(sessionId)
    const agent = getAgent(id)
    return stateOf(id, records, mounted, agent, hasTools() === true)
  }

  async function applyMutation(sessionId, capability, enabled) {
    const id = sessionIdForRequest(sessionId)
    const cap = normalizeCapability(capability)
    if (cap === '') throw new HttpError(400, 'invalid-workshop-capability', '工坊能力无效')
    if (typeof enabled !== 'boolean') throw new HttpError(400, 'invalid-workshop-enabled', '启用状态无效')
    await load()
    const agent = getAgent(id)
    const previous = records.get(id)
    const next = new Map(records)
    const previousCaps = previous === undefined ? new Set() : new Set(previous.capabilities)
    const nextCaps = new Set(previousCaps)

    if (enabled) {
      if (agent === undefined) throw new HttpError(409, 'workshop-session-not-live', '当前会话尚未就绪，无法启用')
      if (hasTools() !== true) throw new HttpError(409, 'workshop-tools-unavailable', '当前部署没有模型工具服务，无法启用')

      const alreadyMounted = mounted.get(id)?.agent === agent
        && mounted.get(id).capabilities.has(cap)
      let attached = false
      if (!alreadyMounted) {
        if (!nextCaps.has(cap)) {
          nextCaps.add(cap)
        }
        attached = attach(agent, cap)
      }
      if (nextCaps.has(cap)) {
        next.set(id, { capabilities: nextCaps, updatedAt: now() })
      }
      try {
        await persist(next)
        records = next
      } catch (error) {
        if (attached) detach(agent, cap)
        throw error
      }
      return state(id)
    }

    nextCaps.delete(cap)
    if (nextCaps.size === 0) next.delete(id)
    else next.set(id, { capabilities: nextCaps, updatedAt: now() })
    await persist(next)
    records = next
    if (agent !== undefined) detach(agent, cap)
    return state(id)
  }

  function set(sessionId, capability, enabled) {
    const run = mutation.then(() => applyMutation(sessionId, capability, enabled))
    mutation = run.catch(() => {})
    return run
  }

  function dispose() {
    for (const entry of mounted.values()) {
      for (const disposers of entry.capabilities.values()) disposeAll(disposers)
    }
    mounted.clear()
  }

  return {
    load,
    state,
    set,
    agentCreated,
    agentDisposed,
    reconcile,
    dispose,
  }
}
