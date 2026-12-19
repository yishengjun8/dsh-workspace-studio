/**
 * One-time import of the old dsh-comfyui data directory into workspace-studio's ComfyUI store.
 *
 * Copy, never move: the old plugin's data stays intact for a rollback. A marker records the
 * source root so later starts do not import again or resurrect deleted records. The new store
 * is the only format the runtime reads after import.
 */
import { cp, mkdir, rename, writeFile, access } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const MARKER = 'legacy-import.json'

async function exists(path) {
  try {
    await access(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

function legacyRoot() {
  const base = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(base, 'data', 'dsh-comfyui')
}

export async function migrateLegacyComfyData(dataDir) {
  const markerPath = join(dataDir, MARKER)
  if (await exists(markerPath)) return { migrated: false, reason: 'already-imported' }
  const source = legacyRoot()
  if (!(await exists(source))) return { migrated: false, reason: 'no-legacy-data' }
  await mkdir(dataDir, { recursive: true })

  const files = [
    'workflows.json',
    'assets.json',
    'tracked.json',
    'media-sizes.json',
    'media-hashes.json',
    'current-image.json',
  ]
  const copied = []
  for (const name of files) {
    const from = join(source, name)
    const to = join(dataDir, name)
    if (!(await exists(from)) || (await exists(to))) continue
    await cp(from, to, { errorOnExist: true, force: false })
    copied.push(name)
  }

  const skillsFrom = join(source, 'skills')
  const skillsTo = join(dataDir, 'skills')
  if (await exists(skillsFrom) && !(await exists(skillsTo))) {
    await cp(skillsFrom, skillsTo, { recursive: true, errorOnExist: true, force: false })
    copied.push('skills/')
  }

  const temporary = `${markerPath}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify({
    at: new Date().toISOString(),
    source,
    copied,
  }, null, 2)}\n`, 'utf8')
  await rename(temporary, markerPath)
  return { migrated: copied.length > 0, source, copied }
}
