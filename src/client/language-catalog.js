/* Filename -> language label only. The CodeMirror descriptors live in languages.js; keeping
   the labels in this leaf module lets the file tree and other non-editor views label files
   without importing CodeMirror or any language pack. */
const EXACT_LABELS = Object.freeze({
  dockerfile: 'docker',
  'dockerfile.dev': 'docker',
  'dockerfile.prod': 'docker',
  'dockerfile.test': 'docker',
  makefile: 'make',
  'package.json': 'json',
  'tsconfig.json': 'json',
  '.gitignore': 'text',
  '.env': 'ini',
  license: 'text',
})

const EXTENSION_LABELS = Object.freeze({
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx',
  ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx',
  json: 'json', jsonc: 'json',
  html: 'html', htm: 'html',
  css: 'css', scss: 'scss', less: 'less',
  md: 'md', markdown: 'md', mdx: 'mdx',
  py: 'py', sql: 'sql',
  xml: 'xml', svg: 'xml',
  yaml: 'yaml', yml: 'yaml',
  c: 'c', h: 'c',
  cc: 'c++', cpp: 'c++', cxx: 'c++', hpp: 'c++',
  java: 'java', rs: 'rust', php: 'php', go: 'go',
  cs: 'cs', csx: 'cs',
  sh: 'sh', bash: 'sh', zsh: 'sh',
  ps1: 'powershell', psm1: 'powershell',
  rb: 'ruby', toml: 'toml',
  ini: 'ini', cfg: 'ini',
})

/**
 * Resolve the short language label used by the editor and the file label.
 * @param name - file name or path.
 * @returns the canonical label, `text` when no language matches.
 */
export function languageLabelFor(name) {
  const lower = String(name ?? '').toLowerCase()
  const exact = EXACT_LABELS[lower]
  if (exact !== undefined) return exact
  const extension = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : ''
  return EXTENSION_LABELS[extension] ?? 'text'
}
