/**
 * Boot-island guard: the layout service and root slot must be published without waiting
 * for any feature chunk, and the packaged client chunks must be complete.
 *
 * The check evaluates the built entry registration and applies its plugin against a fake
 * context. It asserts that `layout` and the root slot appear synchronously, no package
 * chunk is required synchronously by the entry, and no async chunk is requested until the
 * root component actually renders. It also keeps lib/client.chunks.json, the emitted
 * chunks, and package.json's files list in agreement.
 *
 * Run: npm run check:client-boot
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import vm from 'node:vm'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const LIB = join(ROOT, 'lib')
const ENTRY = join(LIB, 'client.js')
const MANIFEST = join(LIB, 'client.chunks.json')
const PACKAGE = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const PACKAGE_ID = PACKAGE.name
const CHUNK_FILE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/u
const REQUIRED_CHUNKS = [
  'client.studio.js',
  'client.explorer.js',
  'client.editor.js',
  'client.music.js',
  'client.comfyui.js',
  'client.comfyui-card.js',
  'client.mindmap.js',
  'client.settings.js',
]
const HEAVY_MARKERS = ['@codemirror', 'EditorView', 'composeMusicScore', 'VCSL', 'dsh-ws-mindmap-canvas', 'ComfyUIWorkshop']
const BOOT_BUDGET = 100 * 1024

const failures = []
const fail = (message) => { failures.push(message) }

if (!existsSync(ENTRY)) {
  console.error('check:client-boot FAILED — missing lib/client.js (run npm run bundle first)')
  process.exit(1)
}

const entryCode = readFileSync(ENTRY, 'utf8')
if (Buffer.byteLength(entryCode) > BOOT_BUDGET) {
  fail(`lib/client.js is ${Buffer.byteLength(entryCode)} bytes, over the ${BOOT_BUDGET}-byte boot budget`)
}
for (const marker of HEAVY_MARKERS) {
  if (entryCode.includes(marker)) fail(`lib/client.js contains heavy feature marker ${JSON.stringify(marker)}`)
}

/* Parse one registration without running its factory. */
function readRegistration(file, fileName) {
  let captured = null
  const context = vm.createContext({
    window: { __ModuleLoader__: { load(manifest) { captured = manifest } } },
  })
  vm.runInContext(readFileSync(file, 'utf8'), context, { filename: fileName })
  if (captured === null) throw new Error(`no __ModuleLoader__.load registration in ${fileName}`)
  return captured
}

let entryRegistration
try {
  entryRegistration = readRegistration(ENTRY, 'lib/client.js')
} catch (error) {
  fail(`lib/client.js registration: ${error instanceof Error ? error.message : String(error)}`)
}

if (entryRegistration !== undefined) {
  if (entryRegistration.id !== PACKAGE_ID) fail(`lib/client.js registers id ${JSON.stringify(entryRegistration.id)}, expected ${JSON.stringify(PACKAGE_ID)}`)
  if (entryRegistration.chunk !== undefined) fail('lib/client.js is registered as a chunk; the boot entry must be the package entry')
  if (entryRegistration.deps !== undefined && entryRegistration.deps.length > 0) {
    fail(`lib/client.js has synchronous chunk deps ${JSON.stringify(entryRegistration.deps)}; the boot entry must not wait for a chunk`)
  }
}

let manifest
try {
  manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
  if (manifest?.entry !== 'client.js' || !Array.isArray(manifest.chunks)) throw new Error('expected { entry: "client.js", chunks: [...] }')
} catch (error) {
  fail(`lib/client.chunks.json: ${error instanceof Error ? error.message : String(error)}`)
}

const chunks = Array.isArray(manifest?.chunks) ? manifest.chunks : []
for (const required of REQUIRED_CHUNKS) {
  if (!chunks.includes(required)) fail(`lib/client.chunks.json does not list required chunk ${required}`)
}
const diskChunks = readdirSync(LIB).filter(name => CHUNK_FILE.test(name)).sort()
if (JSON.stringify([...chunks].sort()) !== JSON.stringify(diskChunks)) {
  fail(`lib/client.chunks.json and lib/client.*.js disagree\n  manifest: ${chunks.join(', ') || '(none)'}\n  disk:     ${diskChunks.join(', ') || '(none)'}`)
}
for (const chunk of chunks) {
  if (typeof chunk !== 'string' || !CHUNK_FILE.test(chunk)) {
    fail(`invalid chunk name ${JSON.stringify(chunk)}`)
    continue
  }
  const file = join(LIB, chunk)
  if (!existsSync(file)) {
    fail(`listed chunk is missing on disk: lib/${chunk}`)
    continue
  }
  let registration
  try {
    registration = readRegistration(file, `lib/${chunk}`)
  } catch (error) {
    fail(`lib/${chunk} registration: ${error instanceof Error ? error.message : String(error)}`)
    continue
  }
  if (registration.id !== PACKAGE_ID) fail(`lib/${chunk} registers id ${JSON.stringify(registration.id)}`)
  if (registration.chunk !== chunk) fail(`lib/${chunk} registers chunk ${JSON.stringify(registration.chunk)}`)
  if (registration.deps === undefined) continue
  if (!Array.isArray(registration.deps)) {
    fail(`lib/${chunk} has an invalid deps field`)
    continue
  }
  for (const dep of registration.deps) {
    const name = typeof dep === 'string' && dep.startsWith('./') ? dep.slice(2) : null
    if (name === null || !CHUNK_FILE.test(name) || !chunks.includes(name)) {
      fail(`lib/${chunk} names an invalid or unlisted chunk dependency ${JSON.stringify(dep)}`)
    }
  }
}

const files = Array.isArray(PACKAGE.files) ? PACKAGE.files : []
for (const required of ['lib/client.*.js', 'lib/client.chunks.json']) {
  if (!files.includes(required)) fail(`package.json files does not include ${JSON.stringify(required)}`)
}
const updateSource = readFileSync(join(ROOT, 'src', 'host', 'update.js'), 'utf8')
if (!updateSource.includes('lib/client.chunks.json') || !updateSource.includes('manifest.chunks')) {
  fail('src/host/update.js does not verify lib/client.chunks.json and its listed chunks')
}

/* Apply the entry with a fake Cordis context and module table. */
if (entryRegistration !== undefined) {
  const required = []
  const asyncRequests = []
  const provided = new Map()
  const rootHooks = []
  const rootRegistrations = []
  const cleanups = []
  const stubDefineStore = (declaration) => ({
    create() {
      let state = declaration.init()
      const actions = {}
      for (const [name, mutate] of Object.entries(declaration.actions)) {
        actions[name] = (...args) => {
          const next = { ...state, panelInfo: { ...state.panelInfo } }
          mutate(next, ...args)
          state = next
        }
      }
      return { actions, getSnapshot: () => state, subscribe: () => () => {} }
    },
  })
  const reactStub = {
    createElement: () => null,
    useEffect: () => {},
    useSyncExternalStore: () => null,
  }
  const makeRequire = (table) => {
    const require = (specifier) => {
      if (specifier.startsWith('./client.')) {
        required.push(specifier)
        throw new Error(`sync chunk require ${specifier}`)
      }
      if (Object.hasOwn(table, specifier)) return table[specifier]
      throw new Error(`unexpected external require ${specifier}`)
    }
    require.async = async (specifier) => {
      asyncRequests.push(specifier)
      throw new Error('async chunk requested before render')
    }
    return require
  }
  let bootExports
  try {
    bootExports = entryRegistration.factory(makeRequire({
      react: reactStub,
      '@deepseek-ai/dsh-client-store': { defineStore: stubDefineStore },
    }))
  } catch (error) {
    fail(`lib/client.js factory failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (bootExports !== undefined) {
    if (!Array.isArray(bootExports.inject) || bootExports.inject.length !== 1 || bootExports.inject[0] !== 'slots') {
      fail(`lib/client.js entry inject must be ["slots"], got ${JSON.stringify(bootExports.inject)}`)
    }
    if (typeof bootExports.apply !== 'function') {
      fail('lib/client.js does not export apply()')
    } else {
      const fakeCtx = {
        effect(execute, label) {
          const dispose = execute()
          if (typeof dispose === 'function') cleanups.push({ dispose, label })
          const returned = () => {}
          return returned
        },
        reflect: {
          provide(name, service) {
            provided.set(name, service)
            return () => { provided.delete(name) }
          },
        },
        slots: {
          provideRoot(hooks) {
            rootHooks.push(hooks)
            return () => {}
          },
          register(options, component) {
            rootRegistrations.push({ options, component })
            return () => {}
          },
        },
      }
      try {
        bootExports.apply(fakeCtx)
      } catch (error) {
        fail(`boot apply() threw: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (provided.get('layout') === undefined) {
        fail('boot apply() did not publish the layout service synchronously')
      } else {
        const layout = provided.get('layout')
        for (const method of ['toggleSidebar', 'selectPanel', 'openDetails', 'closeDetails']) {
          if (typeof layout[method] !== 'function') fail(`boot layout service lacks ${method}()`)
        }
      }
      if (!rootHooks.some(hooks => typeof hooks?.hooks?.panelInfo?.getSnapshot === 'function')) {
        fail('boot apply() did not provideRoot({ hooks: { panelInfo } })')
      }
      const root = rootRegistrations.find(item => item.options?.name === 'root')
      if (root === undefined) {
        fail('boot apply() did not register the root slot')
      } else {
        const names = Object.keys(root.options.children ?? {})
        for (const name of ['sidebar', 'main', 'details', 'shell.overlay']) {
          if (!names.includes(name)) fail(`boot root registration does not declare child slot ${name}`)
        }
        if (typeof root.component !== 'function') fail('boot root registration has no component')
      }
      if (required.length > 0) fail(`boot entry required package chunks synchronously: ${required.join(', ')}`)
      if (asyncRequests.length > 0) fail(`boot apply() requested chunks before the root rendered: ${asyncRequests.join(', ')}`)
      for (const { dispose } of cleanups.reverse()) {
        try { dispose() } catch { /* teardown in the fake context must not throw */ }
      }
    }
  }
}

if (failures.length > 0) {
  console.error('check:client-boot FAILED:\n')
  for (const failure of failures) console.error(`  ${failure}\n`)
  process.exit(1)
}
console.log(`check:client-boot OK — entry ${Buffer.byteLength(entryCode)} B, ${chunks.length} chunks, layout + root published synchronously before any chunk request`)
