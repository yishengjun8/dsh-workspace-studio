/* A row key is authoritative even if its session has not reached the local
   snapshot yet. Never borrow the identity of a same-titled row. */
export function sidebarSessionId(rowKey) {
  return rowKey?.startsWith('session:') ? rowKey.slice('session:'.length) || null : null
}

/* Keep identity separate from the Harness watermark. Pre-hide known members
   even when their group is folded or their archive filter is about to change. */
export function mindmapSidebarVisibility(list, { currentId, blankSessions, isFamily, archived, archivedFilter }) {
  const hiddenIds = new Set()
  const countedIds = new Set()
  for (const id of list.ids) {
    const key = String(id)
    const summary = list.byId[key]
    if (!summary || summary.origin === 'subagent' || summary.origin === 'side') continue
    if (summary.blank) {
      // Only the selected blank has a row, and it never consumes a watermark slot.
      if (key === currentId && (blankSessions.has(key) || isFamily(list, key))) hiddenIds.add(key)
      continue
    }
    if (isFamily(list, key)) hiddenIds.add(key)
    if (archivedFilter === 'default' && archived.has(key)) continue
    if (archivedFilter === 'only' && !archived.has(key)) continue
    countedIds.add(key)
  }

  // Only older, unkeyed rows need a title census. A single ordinary session
  // with that title vetoes the fallback, never the ID-based decision above.
  let titles
  const hidesUnkeyedTitle = (title) => {
    if (!title) return false
    if (!titles) {
      titles = new Map()
      for (const id of countedIds) {
        const summary = list.byId[id]
        const label = summary.title ?? summary.displayTitle
        const name = typeof label === 'string' ? label.trim() : ''
        if (name && titles.get(name) !== false) titles.set(name, hiddenIds.has(id))
      }
    }
    return titles.get(title) === true
  }
  // The Harness count already excludes rendered rows, even ones hidden by CSS.
  const overflowFor = (ids, renderedIds) => {
    let allHidden = ids.length > 0
    let hiddenFolded = 0
    for (const id of ids) {
      const key = String(id)
      if (!countedIds.has(key)) continue
      if (!hiddenIds.has(key)) allHidden = false
      else if (!renderedIds.has(key)) hiddenFolded += 1
    }
    return { allHidden, hiddenFolded }
  }
  return { hiddenIds, countedIds, hidesUnkeyedTitle, overflowFor }
}
