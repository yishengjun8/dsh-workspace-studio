import { readFileSync } from 'node:fs'
import { readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Rolldown, defineConfig } from 'tsdown'

const ID = '@yishengjun8/dsh-workspace-studio'
/* The version of the bundle being built, inlined into the client so the settings page can show
   「当前版本」 the instant it opens, without waiting for a Host round-trip (the Host's own
   /update/installed answer stays authoritative and is preferred when it arrives). package.json
   remains the single source of truth. */
const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const EXTERNALS = [
  'react',
  'react-dom',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-primitives',
]

/* Harness package-local chunk contract: dynamic imports become require.async on
   client.<name>.js files, and every chunk registers itself with the module loader
   under the same package id, naming the chunks it synchronously requires in `deps`.
   The entry registration must never carry a synchronous chunk dependency: the boot
   handler's layout service cannot wait for another download. */
const CLIENT_CHUNK_FILE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/

const localChunkImports = chunk => chunk.imports.filter(file => CLIENT_CHUNK_FILE.test(file))

function localChunkClosure(chunks, start) {
  const order = []
  const seen = new Set([start])
  const visit = (file) => {
    for (const dependency of localChunkImports(chunks[file] ?? { imports: [] })) {
      if (seen.has(dependency)) continue
      seen.add(dependency)
      visit(dependency)
      order.push(dependency)
    }
  }
  visit(start)
  return order
}

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function clientChunksPlugin() {
  return {
    name: 'workspace-studio-client-chunks',
    async buildStart() {
      let files = []
      try {
        files = await readdir('lib')
      } catch { return }
      await Promise.all(files
        .filter(name =>
          name === 'client.chunks.json'
          || CLIENT_CHUNK_FILE.test(name)
          || /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js\.map$/u.test(name))
        .map(name => rm(join('lib', name), { force: true })))
    },
    renderChunk(code, chunk, outputOptions, meta) {
      if (outputOptions.format !== 'cjs') return null
      if (chunk.fileName === 'client.js' && localChunkImports(chunk).length > 0) {
        throw new Error(
          `workspace-studio: the boot entry synchronously imports package chunk(s) ${localChunkImports(chunk).join(', ')}; `
          + 'move the shared code out of the boot dependency island',
        )
      }
      const magic = new Rolldown.RolldownMagicString(code)
      for (const dynamicImport of chunk.dynamicImports) {
        const fileName = dynamicImport.startsWith('./') ? dynamicImport.slice(2) : dynamicImport
        if (!CLIENT_CHUNK_FILE.test(fileName)) continue
        const specifier = `./${fileName}`
        const expression = new RegExp(
          `Promise\\.resolve\\(\\)\\.then\\(\\(\\)\\s*=>\\s*require\\((['"])${escapeRegExp(specifier)}\\1\\)\\)`,
          'gu',
        )
        const matches = [...code.matchAll(expression)]
        if (matches.length === 0) {
          throw new Error(`workspace-studio: dynamic chunk ${JSON.stringify(specifier)} has no generated import expression`)
        }
        const preload = localChunkClosure(meta.chunks, fileName).map(file => `./${file}`)
        const call = preload.length === 0
          ? `require.async(${JSON.stringify(specifier)})`
          : `require.async(${JSON.stringify(specifier)}, { deps: ${JSON.stringify(preload)} })`
        for (const match of matches) {
          magic.overwrite(match.index, match.index + match[0].length, call)
        }
      }
      return magic.hasChanged() ? magic : null
    },
    async writeBundle(_options, bundle) {
      const chunks = Object.values(bundle)
        .filter(item => item.type === 'chunk' && item.fileName !== 'client.js' && CLIENT_CHUNK_FILE.test(item.fileName))
        .map(item => item.fileName)
        .sort()
      await writeFile(
        join('lib', 'client.chunks.json'),
        `${JSON.stringify({ entry: 'client.js', chunks }, null, 2)}\n`,
      )
    },
  }
}

const client = defineConfig({
  name: `${ID}/client`,
  entry: { client: 'src/client/index.js' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  dts: false,
  sourcemap: false,
  minify: true,
  clean: false,
  deps: {
    neverBundle: EXTERNALS,
    alwaysBundle: id => !EXTERNALS.includes(id),
    onlyBundle: false,
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    __DSH_WS_VERSION__: JSON.stringify(VERSION),
  },
  plugins: [clientChunksPlugin()],
  outputOptions: {
    entryFileNames: 'client.js',
    chunkFileNames: 'client.[name].js',
    banner: (chunk) => {
      const isPackageEntry = chunk.fileName === 'client.js'
      const deps = [...new Set(localChunkImports(chunk))].map(file => `./${file}`)
      return `window.__ModuleLoader__.load({ id: ${JSON.stringify(ID)}, ${isPackageEntry ? '' : `chunk: ${JSON.stringify(chunk.fileName)}, `}${deps.length === 0 ? '' : `deps: ${JSON.stringify(deps)}, `}factory: (require) => {`
    },
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
})

/* Host entry: bundle src/host/*.js into the single lib/index.js artifact cordis
   loads; Node builtins stay external and schemastery/iconv-lite remain bare
   runtime imports, so the artifact shape is unchanged. */
const host = defineConfig({
  name: `${ID}/host`,
  entry: { index: 'src/host/index.js' },
  outDir: 'lib',
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  dts: false,
  sourcemap: false,
  minify: false,
  clean: false,
  deps: {
    neverBundle: ['@deepseek-ai/schemastery', 'iconv-lite'],
  },
  outputOptions: {
    entryFileNames: 'index.js',
    codeSplitting: false,
  },
})

/* The package-owned invariant companion (`./invariant`) is deliberately gone: the
   Harness removed `@deepseek-ai/dsh-invariants`, the `ctx.invariants` service, and
   every `<package>/invariant` subpath in 0.2.1-alpha.1, so such a row would inject a
   service that never mounts (Harness upgrade guide
   v0.2.0-rc.2/remove-runtime-invariants). It registered no checks anyway: every
   path-containment, symlink, and write-eligibility check lives in src/host/paths.js
   and src/host/write.js. */

export default [client, host]
