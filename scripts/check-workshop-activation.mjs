/* Zero-dependency self-check for explicit workshop activation.
 *
 * The important invariant is absence by default: booting the coordinator and opening a page must
 * mount nothing, and one session's opt-in must never register into another scope. The rest covers
 * removal, restoration, persistence, unavailable tooling, and corrupt-store quarantine.
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkshopActivation } from '../src/host/workshop-activation.js'
import { hydrateContextSwitches, isContextSwitchOff, setContextSwitchOff } from '../src/client/context-switches.js'

let failures = 0
let checks = 0
const check = (condition, message) => {
  checks += 1
  if (condition) return
  failures += 1
  console.error(`FAIL ${message}`)
}
const equal = (actual, expected, message) => {
  const got = JSON.stringify(actual)
  const want = JSON.stringify(expected)
  check(got === want, `${message} (got ${got}, want ${want})`)
}

const root = await mkdtemp(join(tmpdir(), 'dsh-workshop-activation-'))
const storeA = join(root, 'a', 'activation.json')
const storeB = join(root, 'b', 'activation.json')
await mkdir(join(root, 'a'), { recursive: true })
await mkdir(join(root, 'b'), { recursive: true })

let clock = 1000
const mounted = []
const unmounted = []
const agents = new Map()
let toolsAvailable = true

const make = (storePath) => createWorkshopActivation({
  storePath,
  getAgent: id => agents.get(id),
  hasTools: () => toolsAvailable,
  now: () => ++clock,
  register: {
    comfyui(agentCtx) {
      mounted.push(['comfyui', agentCtx.id])
      return () => { unmounted.push(['comfyui', agentCtx.id]) }
    },
    music(agentCtx) {
      mounted.push(['music', agentCtx.id])
      return () => { unmounted.push(['music', agentCtx.id]) }
    },
  },
})

const agent = id => ({ id, ctx: { id } })
const activation = make(storeA)
await activation.load()

/* The music context pill is passive by default; editor context keeps its existing default. */
hydrateContextSwitches(null)
check(isContextSwitchOff('music', 'a'), 'music score state is off until explicitly enabled')
check(!isContextSwitchOff('editor', 'a'), 'editor file context keeps its existing default-on behavior')
setContextSwitchOff('music', 'a', false)
check(!isContextSwitchOff('music', 'a'), 'clicking the music pill explicitly turns score state on')
setContextSwitchOff('music', 'a', true)
check(isContextSwitchOff('music', 'a'), 'clicking it again turns score state off')

/* A fresh install exposes nothing, even with live sessions and tools available. */
agents.set('a', agent('a'))
activation.agentCreated(agents.get('a'))
equal(mounted, [], 'boot and agent creation mount nothing without an explicit record')
equal(activation.state('a').capabilities, { comfyui: false, music: false }, 'new session defaults both capabilities off')
equal(activation.state('a').available, { comfyui: true, music: true }, 'availability does not imply activation')

/* One capability in one session mounts only there. */
let state = await activation.set('a', 'comfyui', true)
equal(state.capabilities, { comfyui: true, music: false }, 'ComfyUI can be enabled alone')
equal(state.effective, { comfyui: true, music: false }, 'enabled ComfyUI is mounted in the live session')
equal(mounted, [['comfyui', 'a']], 'only the selected capability/session registers')
equal(activation.state('a').capabilities.music, false, 'the other capability stays off')
agents.set('b', agent('b'))
activation.agentCreated(agents.get('b'))
equal(activation.state('b').capabilities, { comfyui: false, music: false }, 'another session is unaffected')
equal(mounted.length, 1, 'another session receives no registration')

/* Independent capability, idempotent enable, and removal. */
await activation.set('a', 'music', true)
await activation.set('a', 'music', true)
equal(mounted, [['comfyui', 'a'], ['music', 'a']], 'music mounts once and duplicate enable is idempotent')
state = await activation.set('a', 'comfyui', false)
equal(state.capabilities, { comfyui: false, music: true }, 'ComfyUI can be disabled without disabling music')
equal(unmounted, [['comfyui', 'a']], 'disable removes the scoped registration')
equal(activation.state('a').effective, { comfyui: false, music: true }, 'effective state follows removal')

/* A Host restart / recreated agent restores only the explicit choice. */
const reloaded = make(storeA)
await reloaded.load()
equal(reloaded.state('a').capabilities, { comfyui: false, music: true }, 'stored choice survives reload')
agents.set('a', agent('a'))
reloaded.agentCreated(agents.get('a'))
equal(mounted.at(-1), ['music', 'a'], 'recreated agent remounts the stored capability')
equal(reloaded.state('a').effective.music, true, 'restored capability is effective')

/* A missing tools service fails closed and does not create a record. */
toolsAvailable = false
let rejected = false
try {
  await reloaded.set('b', 'music', true)
} catch {
  rejected = true
}
check(rejected, 'enabling fails when the tools service is unavailable')
equal(reloaded.state('b').capabilities, { comfyui: false, music: false }, 'failed enable does not persist')
toolsAvailable = true

/* Persisted JSON keeps only the active flags. */
const saved = JSON.parse(await readFile(storeA, 'utf8'))
equal(saved.version, 1, 'store carries the current schema version')
equal(saved.sessions.map(entry => entry.id), ['a'], 'disabled sessions are not retained')
equal(saved.sessions[0].capabilities, ['music'], 'only the enabled capability is stored')

/* A foreign/corrupt file is quarantined and treated as an empty (passive) store. */
await writeFile(storeB, '{"version":999,"sessions":[]}', 'utf8')
const corrupt = make(storeB)
await corrupt.load()
equal(corrupt.state('a').capabilities, { comfyui: false, music: false }, 'foreign store degrades to all-off')
const entries = await readdir(join(root, 'b'))
check(entries.includes('.corrupt'), 'unusable store is moved into quarantine')

reloaded.dispose()
corrupt.dispose()
await rm(root, { recursive: true, force: true })

if (failures > 0) {
  console.error(`\n${failures} of ${checks} checks failed`)
  process.exit(1)
}
console.log(`workshop activation: ${checks} checks passed`)
