/**
 * ComfyUI integration gate: configuration/redaction, legacy-data migration, capability-token
 * signing, the Host service + route hub, tool registration and the token-gated media stream.
 *
 * Runs without a real ComfyUI: a tiny in-process HTTP stub answers /system_stats and /view.
 * The ported graph/store/skill-pack/transfer tests run from the npm script after this file.
 *
 * Run: node scripts/check-comfyui.mjs   (npm run check:comfyui)
 */
import { createServer } from 'node:http'
import { EventEmitter } from 'node:events'
import { Readable, Writable } from 'node:stream'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  mergeComfyConfig,
  readComfyOverrides,
  redactedComfyConfig,
  resolveComfyBaseConfig,
  sanitizeComfyOverrides,
  writeComfyOverrides,
} from '../src/host/comfyui/config.js'
import { createMediaSigner } from '../src/host/comfyui/media.js'
import { migrateLegacyComfyData } from '../src/host/comfyui/migrate.js'
import { createComfyUIService } from '../src/host/comfyui/service.js'
import { createComfyRouteHub } from '../src/host/comfyui/hub.js'
import { handleComfyCapabilityRequest } from '../src/host/comfyui/capability.js'
import { registerComfyUITools } from '../src/host/comfyui/tools.js'

let passed = 0
const failures = []
async function check(label, run) {
  try {
    await run()
    passed += 1
    console.log(`PASS: ${label}`)
  } catch (error) {
    failures.push(`${label}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
    console.log(`FAIL: ${label}`)
  }
}

class CaptureResponse {
  constructor() { this.status = undefined; this.headers = {}; this.body = undefined }
  get headersSent() { return this.status !== undefined }
  writeHead(status, headers) { this.status = status; this.headers = headers }
  end(body) { this.body = body }
}

const root = await mkdtemp(join(tmpdir(), 'ws-comfyui-check-'))
const legacyHome = join(root, 'legacy-home')
const legacyDir = join(legacyHome, 'data', 'dsh-comfyui')
const dataDir = join(root, 'data')
const previousDshHome = process.env.DSH_HOME

try {
  await check('config validates, merges, and redacts the API key', async () => {
    const base = resolveComfyBaseConfig({ dataDir, baseUrl: 'http://127.0.0.1:8188' })
    assert.equal(base.dataDir, dataDir)
    assert.equal(base.maxAssets, 200)
    assert.equal(base.timeoutMs, 900_000)
    assert.throws(() => sanitizeComfyOverrides({ baseUrl: 'file:///etc/passwd' }, { strict: true }))
    assert.throws(() => sanitizeComfyOverrides({ skillsDir: 'relative/path' }, { strict: true }))
    const clean = sanitizeComfyOverrides({
      baseUrl: 'http://127.0.0.1:9000/',
      apiKeyEnv: 'MY_COMFY_KEY',
      comfyuiDirs: ['D:\\ComfyUI', 'D:\\ComfyUI', ''],
    })
    assert.deepEqual(clean, {
      baseUrl: 'http://127.0.0.1:9000',
      apiKeyEnv: 'MY_COMFY_KEY',
      comfyuiDirs: ['D:\\ComfyUI'],
    })
    const merged = mergeComfyConfig(base, clean)
    assert.equal(merged.baseUrl, 'http://127.0.0.1:9000')
    assert.equal(merged.dataDir, dataDir)
    const redacted = JSON.stringify(redactedComfyConfig(merged, true, join(dataDir, 'skills')))
    assert.equal(redacted.includes('apiKey'), true) // only the env-var NAME is present
    assert.equal(redacted.includes('hasApiKey'), true)
    assert.equal(redacted.includes('secret-value'), false)
  })

  await check('config overrides persist and reload', async () => {
    await writeComfyOverrides(dataDir, {
      baseUrl: 'http://127.0.0.1:8188',
      apiKeyEnv: 'COMFYUI_API_KEY',
      mediaHost: '',
      comfyuiDirs: [],
      skillsDir: '',
      outputDir: '',
    })
    const loaded = await readComfyOverrides(dataDir)
    assert.equal(loaded.baseUrl, 'http://127.0.0.1:8188')
  })

  await check('legacy data migrates once and never overwrites the new store', async () => {
    await mkdir(join(legacyDir, 'skills', 'pack-1'), { recursive: true })
    await writeFile(join(legacyDir, 'workflows.json'), JSON.stringify([{ id: 'legacy-1', name: 'legacy' }]))
    await writeFile(join(legacyDir, 'skills', 'pack-1', 'SKILL.md'), 'legacy skill')
    process.env.DSH_HOME = legacyHome
    const target = join(root, 'migrated')
    const first = await migrateLegacyComfyData(target)
    assert.equal(first.migrated, true)
    assert.deepEqual(JSON.parse(await readFile(join(target, 'workflows.json'), 'utf8')), [{ id: 'legacy-1', name: 'legacy' }])
    assert.equal(await readFile(join(target, 'skills', 'pack-1', 'SKILL.md'), 'utf8'), 'legacy skill')
    await writeFile(join(target, 'workflows.json'), JSON.stringify([{ id: 'new-1', name: 'new' }]))
    const second = await migrateLegacyComfyData(target)
    assert.equal(second.migrated, false)
    assert.deepEqual(JSON.parse(await readFile(join(target, 'workflows.json'), 'utf8')), [{ id: 'new-1', name: 'new' }])
    assert.equal(await readFile(join(legacyDir, 'workflows.json'), 'utf8') !== '', true)
  })

  await check('media capability tokens verify, reject tampering, and survive a restart', async () => {
    const signerDir = join(root, 'signer')
    const signer = await createMediaSigner(signerDir)
    const ref = { filename: 'cat.png', subfolder: '', type: 'output' }
    const token = signer.mediaToken(ref)
    assert.deepEqual(signer.readMediaToken(token), ref)
    assert.equal(signer.readMediaToken(`${token}x`), undefined)
    assert.equal(signer.mediaToken({ filename: '../cat.png', subfolder: '', type: 'output' }), undefined)
    assert.equal(signer.mediaToken({ filename: 'cat.png', subfolder: '../x', type: 'output' }), undefined)
    const again = await createMediaSigner(signerDir)
    assert.deepEqual(again.readMediaToken(token), ref)
    const exportToken = signer.exportUrl(['w1', 'w2'], 'presets.zip', 'http://example.test/a').split('token=')[1].split('&')[0]
    const parsed = await signer.readExportToken(decodeURIComponent(exportToken))
    assert.deepEqual(parsed.ids, ['w1', 'w2'])
    assert.equal(await signer.readExportToken(decodeURIComponent(exportToken), Date.now() + 11 * 60 * 1000), undefined)
  })

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
  const manualHistory = {
    'prompt-manual': {
      outputs: {
        92: { images: [{ filename: 'manual-result.png', subfolder: '', type: 'output' }] },
      },
      status: { status_str: 'success', completed: true },
      prompt: [0, 'prompt-manual', {}, { extra_pnginfo: { workflow: { id: 'wf-manual', name: 'Manual Test Workflow' } } }, []],
    },
  }
  const comfy = createServer((req, res) => {
    if (req.url.startsWith('/system_stats') || req.url.startsWith('/api/system_stats')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ system: { comfyui_version: 'stub-1.0' } }))
      return
    }
    if (req.url.startsWith('/view') || req.url.startsWith('/api/view')) {
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(png.length) })
      res.end(png)
      return
    }
    const history = req.url.match(/^(?:\/api)?\/history\/([^/?]+)/)
    if (history !== null) {
      const entry = manualHistory[decodeURIComponent(history[1])]
      if (entry !== undefined) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ [decodeURIComponent(history[1])]: entry }))
        return
      }
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end('{}')
  })
  await new Promise(resolve => comfy.listen(0, '127.0.0.1', resolve))
  const comfyPort = comfy.address().port
  const webServer = { port: 34567, host: '127.0.0.1' }
  const ctx = {
    get: name => name === 'webServer' ? webServer : undefined,
    logger: { warn: (...args) => console.warn('[warn]', ...args), info: () => {}, debug: () => {} },
  }
  const service = await createComfyUIService(ctx, {
    dataDir: join(root, 'service-data'),
    baseUrl: `http://127.0.0.1:${comfyPort}`,
  })
  await service.init()
  const runtime = service.runtime
  const hub = createComfyRouteHub(ctx, runtime)

  try {
    await check('service signs media URLs and updates configuration in place', async () => {
      const ref = { filename: 'cat.png', subfolder: '', type: 'output' }
      const url = runtime.mediaUrl(ref)
      assert.equal(typeof url, 'string')
      const parsed = new URL(url)
      assert.equal(parsed.pathname, '/workspace-studio/comfyui-media/media')
      assert.equal(parsed.searchParams.get('file'), 'cat.png')
      assert.deepEqual(runtime.readMediaToken(parsed.searchParams.get('token')), ref)
      const result = await runtime.updateConfig({ mediaHost: 'http://media.example.test' })
      assert.deepEqual(result, { ok: true })
      assert.equal(runtime.getConfig().mediaHost, 'http://media.example.test')
      assert.equal((await readComfyOverrides(runtime.getConfig().dataDir)).mediaHost, 'http://media.example.test')
    })

    await check('route hub serves config and workflow reads', async () => {
      assert.equal(hub.exactPaths.includes('/comfyui/config'), true)
      assert.equal(hub.exactPaths.includes('/comfyui/workflows'), true)
      for (const path of ['/comfyui/config', '/comfyui/workflows', '/comfyui/assets', '/comfyui/assets/ingest', '/comfyui/jobs/actions', '/comfyui/workflows/skill/raw']) {
        assert.equal(hub.exactPaths.includes(path), true, path)
      }
      const request = new EventEmitter()
      request.method = 'GET'
      request.url = '/workspace-studio/api/comfyui/config'
      request.headers = { host: '127.0.0.1:34567' }
      const response = new CaptureResponse()
      const handled = await hub.handle(request, response, new URL('http://x/workspace-studio/api/comfyui/config'), '/workspace-studio/api')
      assert.equal(handled, true)
      assert.equal(response.status, 200)
      const body = JSON.parse(Buffer.from(response.body).toString('utf8'))
      assert.equal(body.baseUrl.startsWith('http://127.0.0.1:'), true)
      assert.equal('apiKey' in body, false)
    })

    await check('route hub saves configuration through a JSON POST body', async () => {
      const request = Readable.from([
        Buffer.from(JSON.stringify({ patch: { apiKeyEnv: 'CHECK_COMFY_KEY' } })),
      ])
      request.method = 'POST'
      request.url = '/workspace-studio/api/comfyui/config'
      request.headers = { host: '127.0.0.1:34567', 'content-type': 'application/json' }
      const response = new CaptureResponse()
      const handled = await hub.handle(request, response, new URL('http://x/workspace-studio/api/comfyui/config'), '/workspace-studio/api')
      assert.equal(handled, true)
      assert.equal(response.status, 200)
      const body = JSON.parse(Buffer.from(response.body).toString('utf8'))
      assert.equal(body.ok, true)
      assert.equal(body.config.apiKeyEnv, 'CHECK_COMFY_KEY')
      assert.equal(runtime.getConfig().apiKeyEnv, 'CHECK_COMFY_KEY')
    })

    await check('route hub probes the stub ComfyUI server', async () => {
      const request = { method: 'POST', url: '/workspace-studio/api/comfyui/test', headers: { host: '127.0.0.1:34567' } }
      const response = new CaptureResponse()
      const handled = await hub.handle(request, response, new URL('http://x/workspace-studio/api/comfyui/test'), '/workspace-studio/api')
      assert.equal(handled, true)
      assert.equal(response.status, 200)
      const body = JSON.parse(Buffer.from(response.body).toString('utf8'))
      assert.equal(body.ok, true)
      assert.equal(body.version, 'stub-1.0')
    })

    await check('manual ingest pulls a completed history entry into assets', async () => {
      const result = await runtime.ingestAsset('prompt-manual')
      assert.equal(result.ok, true)
      assert.equal(result.existed, false)
      assert.equal(result.asset.workflowName, 'Manual Test Workflow')
      assert.equal(result.asset.source, 'manual')
      assert.equal(result.asset.media.length, 1)
      assert.equal(result.asset.media[0].filename, 'manual-result.png')
      const again = await runtime.ingestAsset('prompt-manual')
      assert.equal(again.ok, true)
      assert.equal(again.existed, true)
      assert.equal((await runtime.listAssets()).filter(asset => asset.promptId === 'prompt-manual').length, 1)
    })

    await check('signed media route streams bytes through the Host', async () => {
      const ref = { filename: 'cat.png', subfolder: '', type: 'output' }
      const url = new URL(runtime.mediaUrl(ref))
      const chunks = []
      const response = new Writable({ write(chunk, _encoding, callback) { chunks.push(chunk); callback() } })
      response.status = undefined
      response.headers = {}
      response.writeHead = function (status, headers) { this.status = status; this.headers = headers }
      const request = { method: 'GET', url: url.pathname + url.search, headers: {} }
      await handleComfyCapabilityRequest(runtime, request, response, url)
      assert.equal(response.status, 200)
      assert.equal(response.headers['content-type'], 'image/png')
      assert.deepEqual(Buffer.concat(chunks), png)
    })

    await check('signed media route rejects unsupported types and bad tokens', async () => {
      const badType = new URL(runtime.mediaUrl({ filename: 'evil.html', subfolder: '', type: 'output' }))
      const response = new CaptureResponse()
      await handleComfyCapabilityRequest(runtime, { method: 'GET', url: badType.pathname + badType.search, headers: {} }, response, badType)
      assert.equal(response.status, 415)
      const badToken = new URL('http://x/workspace-studio/comfyui-media/media?token=nope')
      const response2 = new CaptureResponse()
      await handleComfyCapabilityRequest(runtime, { method: 'GET', url: badToken.pathname + badToken.search, headers: {} }, response2, badToken)
      assert.equal(response2.status, 403)
    })

    await check('ComfyUI tool registration covers the four agent tools', async () => {
      const names = []
      const tools = { register: tool => { names.push(tool.name); return () => {} } }
      const disposers = registerComfyUITools({ tools, get: () => undefined }, runtime)
      assert.deepEqual(names.sort(), ['comfyui_object_info', 'comfyui_run', 'comfyui_skill', 'comfyui_workflow'])
      for (const dispose of disposers) dispose()
    })
  } finally {
    service.dispose()
    await new Promise(resolve => comfy.close(resolve))
  }
} finally {
  if (previousDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousDshHome
  await rm(root, { recursive: true, force: true })
}

if (failures.length > 0) {
  console.error(`\ncheck:comfyui FAILED — ${failures.length} problem(s):\n`)
  for (const failure of failures) console.error(`${failure}\n`)
  process.exit(1)
}
console.log(`check:comfyui OK — ${passed} integration checks passed`)
