/* Regression: invisible children of a replaced root must never unhide the
   current root, nor may the root hide a different session with its title. */
import assert from 'node:assert/strict'
import { mindmapSidebarVisibility, sidebarSessionId } from '../src/client/mindmap/sidebar-visibility.js'

const family = new Set(['root', 'branch', 'untitled'])
const byId = {
  root: { displayTitle: 'Map' },
  old: { displayTitle: 'Map' },
  branch: { displayTitle: 'Branch' },
  side: { origin: 'side', displayTitle: 'Map' },
  untitled: { displayTitle: '' },
  pending: { blank: true },
  ordinaryBlank: { blank: true },
}
for (let i = 0; i < 6; i++) byId[`child${i}`] = { origin: 'subagent', parentId: 'old', displayTitle: 'Map' }
const visibility = (archivedFilter = 'default', currentId = 'pending') => mindmapSidebarVisibility(
  { ids: Object.keys(byId), byId }, {
    currentId, archivedFilter, archived: new Set(['old', 'branch']), blankSessions: new Set(['pending']),
    isFamily: (_list, id) => family.has(id),
  },
)

const initial = visibility()
assert.deepEqual([...initial.countedIds], ['root', 'untitled'])
assert.equal(initial.hiddenIds.has(sidebarSessionId('session:root')), true)
assert.equal(initial.hiddenIds.has('untitled'), true)
assert.equal(initial.hidesUnkeyedTitle('Map'), true)
assert.equal(initial.hidesUnkeyedTitle(''), false)
assert.equal(initial.hiddenIds.has('pending'), true)
assert.deepEqual(visibility('show').overflowFor(['root', 'old'], new Set(['root'])),
  { allHidden: false, hiddenFolded: 0 }, 'An ordinary archived namesake must keep its expand button in the show view')
assert.equal(visibility('default', 'ordinaryBlank').hiddenIds.has('ordinaryBlank'), false)
assert.equal(visibility('default', 'root').hiddenIds.has('pending'), false)
assert.equal(sidebarSessionId('workspace:root'), null)
assert.equal(sidebarSessionId('session:'), null)
assert.equal(sidebarSessionId(null), null)
assert.equal(sidebarSessionId('session:key:with:colon'), 'key:with:colon')

byId.ordinary = { displayTitle: 'Map' }
const mixed = visibility()
assert.equal(mixed.hiddenIds.has(sidebarSessionId('session:root')), true)
assert.equal(mixed.hiddenIds.has(sidebarSessionId('session:ordinary')), false)
assert.equal(mixed.hiddenIds.has(sidebarSessionId('session:unknown')), false)
assert.equal(mixed.hidesUnkeyedTitle('Map'), false)
assert.deepEqual(['session:root', 'session:ordinary'].filter(key => !mixed.hiddenIds.has(sidebarSessionId(key))),
  ['session:ordinary'], 'Flat and search rows must use the same IDs regardless of title or markup')
assert.deepEqual(mixed.overflowFor(['root', 'side', 'pending', 'old'], new Set()), { allHidden: true, hiddenFolded: 1 })
assert.deepEqual(mixed.overflowFor(Object.keys(byId), new Set(['root'])), { allHidden: false, hiddenFolded: 1 })
assert.deepEqual(mixed.overflowFor(['root', 'ordinary'], new Set(['root'])), { allHidden: false, hiddenFolded: 0 })

const only = visibility('only')
assert.deepEqual([...only.countedIds], ['old', 'branch'])
assert.equal(only.hiddenIds.has('old'), false)
assert.equal(only.hiddenIds.has('branch'), true)
assert.deepEqual(only.overflowFor(Object.keys(byId), new Set()), { allHidden: false, hiddenFolded: 1 })
assert.deepEqual(visibility('show').overflowFor(Object.keys(byId), new Set()), { allHidden: false, hiddenFolded: 3 })
console.log('check:mindmap-sidebar OK — keyed rows, duplicate titles, blanks, archive filters and overflow')
