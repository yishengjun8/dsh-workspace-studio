import { MINDMAP_HIDER_THROTTLE_MS, WORKSPACE_VIEW_STORE_KEY } from '../constants.js'
import { createStyleSheet } from '../style-sheet.js'
import { currentSessionOf } from '../controllers.js'
import { isMindmapFamilySession } from './panel.js'
import { mindmapRegistry } from './registry.js'
import { mindmapSidebarVisibility, sidebarSessionId } from './sidebar-visibility.js'

/* Hides mind-map family sessions (root + every fork descendant) from the
   sidebar list; each mind map is shown by its self-drawn entry instead. Session
   ids drive the stylesheet, row classes and overflow counts. Only rows without
   ids use the conservative title / selected blank fallback.

   Scan cost is bounded: records are filtered to row/overflow mutations before a
   scan, an unchanged signature skips every DOM write, and the body guard
   re-anchors only when the observed target was replaced. Class attributes are
   watched because React's className rewrite on becoming the current session
   wipes the hidden class with no childList record; those rewrites are re-hidden
   in the same animation frame, so no flash.

   Hiding has TWO outputs on purpose (a stylesheet plus the row class). The
   sidebar's row animation is a FLIP that measures post-update row rects INSIDE
   the React commit (AnimatedRows' getSnapshotBeforeUpdate/componentDidUpdate)
   and translates each row by the measured delta; a row removed only AFTER that
   measurement (the observer runs after the commit) makes every delta below it
   stale by the removed height, so those rows start above their final place and
   glide too far — "the group expands and everything under it rolls down from far
   above". The decision is therefore ALSO published as selectors (same idiom as
   the collections filter): a row the census knows carries `display:none` from
   the moment React inserts it, so it never enters that measurement. The class
   pass stays as belt-and-braces for unkeyed rows and the stylesheet size cap.
   The count is patched from the Harness's own `sessions.expand` number, minus
   only the hidden rows it still counts (hidden, not rendered): the Harness
   computes that number from its archived filter and session watermark, so
   recomputing locally would encode a sidebar model that no longer exists.

   That patch writes ONLY the value of the text node React owns. Replacing the
   child (the old `textContent` write) detaches React's HostText instance, so
   every later count lands outside the document and the button keeps a stale
   number — the next pass subtracts from that stale value, the displayed count
   climbs instead of reaching zero, and the "nothing left to reveal" branch never
   fires. The baseline is likewise the last text the Harness itself wrote (from
   its characterData records), never a value this pass wrote.

   A Harness expand click raises its watermark by five RAW rows, so a click can
   reveal five rows this hider hides and nothing on screen: each click is
   followed by a bounded series of the same clicks until one row is visible, the
   Harness switches to its collapse label, or the count is exhausted.

   The archived filter itself is read from ui-workspace's persisted view state
   (the current workspace view key) with a rendered-rows fallback, never from a
   Workspace snapshot field: the snapshot never carried one. */

/* The published-sheet id; one sheet per install, removed on dispose. */
const HIDDEN_ROWS_STYLE_ID = 'dsh-ws-mindmap-hidden-rows'
/* THE sheet the census hides rows through (see style-sheet.js). */
const hiddenRowsSheet = createStyleSheet(HIDDEN_ROWS_STYLE_ID)
/* Same ceiling as the collections filter: a pathological profile must not build
   a giant sheet (the class pass still hides whatever falls outside it). */
const HIDDEN_SESSION_RULE_MAX = 4000
/* Rows one Harness expand click adds (WorkspaceBrowser's SESSION_WATERMARK_BASE). */
const OVERFLOW_ROWS_PER_CLICK = 5
/* Backstop for the click advance: a profile with more folded rows than this in a
   single group simply needs a second click (the advance is user-driven, not a loop). */
const OVERFLOW_ADVANCE_MAX = 40
const REGION = '[data-slot="sidebar.workspaces"]'

/* Selectors are built from Harness-minted ids (never user text) but are still
   escaped: a quote inside an id would break out of the attribute selector. */
const escapeAttribute = (value) => String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')

/** Selectors that keep the census-hidden rows and pointless overflow buttons out of layout.
 *  @param hiddenIds - session ids the census decided to hide (data-side twin of the row pass).
 *  @param buttonKeys - group keys (`workspaceId`, `''` for the ungrouped bucket) whose every
 *    session is already hidden, i.e. whose overflow button has nothing left to reveal.
 *  @returns the sheet text (empty when nothing is hidden). */
function hiddenRowsCss(hiddenIds, buttonKeys) {
  const rules = []
  let count = 0
  for (const id of hiddenIds) {
    if (count >= HIDDEN_SESSION_RULE_MAX) break
    rules.push(`${REGION} [data-row-key="session:${escapeAttribute(id)}"]{display:none}`)
    count += 1
  }
  for (const key of buttonKeys) {
    rules.push(`${REGION} [data-row-key="overflow:${escapeAttribute(key)}"]{display:none}`)
  }
  return rules.join('\n')
}

/* The archived-row filter is ui-workspace's private view-store choice: the
   Workspace snapshot never exposed it, so the count logic reads it where the
   feature itself persists it (not a previous version's key) and falls back to what
   is on screen when that storage is absent or unreadable. `show`/`only` both
   render archived rows; `default` hides them. */
function archivedFilterOf(renderedIds, archived) {
  try {
    if (typeof localStorage !== 'undefined') {
      const filter = JSON.parse(localStorage.getItem(WORKSPACE_VIEW_STORE_KEY) ?? 'null')?.archivedFilter
      if (filter === 'default' || filter === 'show' || filter === 'only') return filter
    }
  } catch {
    /* Storage unavailable or holding a foreign shape: use the rendered rows. */
  }
  for (const id of renderedIds) if (archived.has(id)) return 'show'
  return 'default'
}

export function installMindmapBranchHider(getSessionList, getArchivedSessionIds, getWorkspaces) {
  if (typeof document === 'undefined') return () => {}
  let timer = 0
  let lastRun = 0
  /* Pending frame-coalesced re-hide (row-class rewrite path below). */
  let frame = 0
  /* Signature of the last applied scan (all driving inputs + the resulting
     row states + overflow-button texts): an identical scan writes nothing. */
  let lastSignature = null
  /* Overflow-button text bookkeeping. The Harness renders the count as the
     button's single text child, and React owns that node: patching it means
     writing the node's VALUE, never replacing the child (see the module header).
     `patchedButtons` holds `{base, written}` per patched button — `base` is the
     Harness's text the patch was computed from, `written` is what this hider put
     in its place, so a later pass can tell "still ours" from "React rewrote it".
     `harnessTexts` remembers the Harness's own text per TEXT NODE (React may
     replace the node on a label switch, which is a fresh baseline), and
     `ownTextWrites` marks this hider's writes so a characterData record can
     never be mistaken for the Harness's. */
  const patchedButtons = new WeakMap()
  const harnessTexts = new WeakMap()
  const ownTextWrites = new WeakMap()
  /* Write through the live text node React owns. A replaced child would detach
     React's HostText instance and freeze the visible count. */
  const writeButtonText = (button, text) => {
    const node = button.firstChild
    if (node === null || node.nodeType !== 3 || node.nextSibling !== null) return false
    /* Already there: no write, no record, no reason to disturb React. */
    if (node.nodeValue === text) return true
    ownTextWrites.set(node, text)
    node.nodeValue = text
    return true
  }
  /* The Harness's own count for a button. While the visible text is still this
     hider's patch, the baseline is the last text the Harness wrote to that node
     (or the value the patch was computed from); otherwise React owns the text and
     it IS the baseline. Never the number this pass wrote. */
  const harnessTextOf = (button) => {
    const currentText = button.textContent ?? ''
    const stored = patchedButtons.get(button)
    if (stored === undefined || currentText !== stored.written) return currentText
    const node = button.firstChild
    if (node !== null && node.nodeType === 3) {
      const captured = harnessTexts.get(node)
      if (captured !== undefined) return captured
    }
    return stored.base
  }
  /* Put the Harness's count back; no-op once React owns the current text again. */
  const restoreButtonText = (button) => {
    const original = patchedButtons.get(button)
    if (original === undefined) return
    /* Unmark first: a later foreign rewrite of the SAME node must rescan again
       (the marker deletion costs at most one extra no-op scan). */
    patchedButtons.delete(button)
    if ((button.textContent ?? '') !== original.written) return
    writeButtonText(button, original.base)
  }
  /* Record every Harness count write before a scan can read the button (this runs
     at the START of a mutation batch, before `apply` can write again, so the node
     values it reads are the ones the records carry). Returns the records that are
     this hider's own writes, so the mutation filter does not treat them as news. */
  const captureButtonTexts = (records) => {
    const own = new WeakSet()
    for (const record of records) {
      if (record.type !== 'characterData' || !(record.target instanceof Text)) continue
      const node = record.target
      if (ownTextWrites.get(node) === node.nodeValue) {
        /* Consume the marker: a later Harness write of the SAME text is still a
           fresh baseline, and value equality alone could never tell them apart. */
        ownTextWrites.delete(node)
        own.add(record)
        continue
      }
      if (node.parentElement?.closest?.('button[aria-expanded]') == null) continue
      harnessTexts.set(node, node.nodeValue ?? '')
    }
    return own
  }
  /* The published sheet (see the module header): the shared style-sheet primitive owns create-lazily / reuse / write-on-change / dispose in one place. */
  const publishHiddenRows = (css) => hiddenRowsSheet.publish(css)
  /* Whether a mutation batch can change what this hider renders: a session row
     or overflow button added / removed / rewritten — everything else (panel
     button/label renders, seat re-anchors, decorative nodes, this hider's own
     count patches) cannot alter any hidden class or count.
     @param ownRecords - characterData records this batch that are this hider's own
       count writes (see captureButtonTexts): not news. */
  const mutatesHiderState = (records, ownRecords) => {
    for (const record of records) {
      /* Row identity/class rewrites use the frame path below. */
      if (record.type === 'attributes') continue
      /* Text rewrites matter in two places the row/button passes READ: the
         overflow button's count (the archived-filter switch and watermark
         changes rewrite just that number) and a row's title. React writes text
         through characterData, which carries no childList record, so without
         this branch a filter switch leaves a stale count. */
      if (record.type === 'characterData') {
        if (ownRecords?.has(record) === true) continue
        const parent = record.target.parentElement
        if (!(parent instanceof Element)) continue
        if (parent.closest('button[aria-expanded]') !== null) return true
        if (parent.closest('[role="treeitem"]') !== null) return true
        continue
      }
      const target = record.target
      if (target instanceof Element) {
        if (target.tagName === 'BUTTON') {
          /* Count patches write the text node's value (characterData above), so a
             childList change on an overflow button means React replaced its text
             node — a fresh baseline that must rescan. Plain panel buttons cannot
             affect hiding or counts. */
          if (target.getAttribute('aria-expanded') !== null) return true
          continue
        }
        /* Any rewrite INSIDE a session row (title span replaced, row rebuilt
           from within) changes what the row pass reads. */
        if (target.closest('[role="treeitem"]') !== null) return true
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 && node.nodeType !== 11) continue
        if (node.matches?.('[role="treeitem"],button[aria-expanded]') === true
          || node.querySelector?.('[role="treeitem"],button[aria-expanded]') !== null) return true
      }
      for (const node of record.removedNodes) {
        if (node.nodeType !== 1 && node.nodeType !== 11) continue
        if (node.matches?.('[role="treeitem"],button[aria-expanded]') === true
          || node.querySelector?.('[role="treeitem"],button[aria-expanded]') !== null) return true
      }
    }
    return false
  }
  const apply = () => {
    timer = 0
    lastRun = Date.now()
    /* Re-anchor the observer to the sidebar slot whenever this runs: the slot
       may have appeared (initial fallback was body) or been re-created. */
    ensureObserved()
    /* No mind-map docs: skip the session walk (the observer may still fire on
       container/body mutations) but clear any applied hidden class so rows
       self-heal the moment the last doc disappears. */
    if (mindmapRegistry.getDocs().length === 0) {
      const browser = document.querySelector('[data-slot="sidebar.workspaces"]')
      if (browser !== null) {
        for (const row of browser.querySelectorAll('[role="treeitem"].dsh-ws-mindmap-hidden-row')) {
          row.classList.remove('dsh-ws-mindmap-hidden-row')
        }
        for (const button of browser.querySelectorAll('button[data-row-key^="overflow:"]')) {
          button.classList.remove('dsh-ws-mindmap-no-overflow')
          restoreButtonText(button)
        }
      }
      publishHiddenRows('')
      lastSignature = null
      return
    }
    const list = getSessionList()
    const archived = new Set((getArchivedSessionIds?.() ?? []).map(String))
    /* In-flight mind-map blank sessions: prune what the registry now knows as
       a doc branch (or what vanished / got archived after a failed doc write
       — the view archives the fresh session so it cannot outlive its entry).
       Never prune on "not in list": the store projection may lag the creation
       RPC, and dropping the mark there would leave the row visible. */
    for (const id of [...mindmapBlankSessions]) {
      if (archived.has(id) || mindmapRegistry.isBranch(id)) mindmapBlankSessions.delete(id)
    }
    const currentId = currentSessionOf(list.byId) ?? null
    /* The sidebar on screen is the truth for two things the Workspace snapshot
       cannot answer: which sessions are rendered at all (the Harness folds
       groups with a watermark) and whether archived rows are being shown
       (`WorkspaceSnapshot` has no archived filter — that choice lives in
       ui-workspace's private view store). Read both off the rendered rows,
       which carry `data-row-key="session:<id>"`. */
    const browser = document.querySelector('[data-slot="sidebar.workspaces"]')
    if (browser === null) return
    const rows = []
    const renderedIds = new Set()
    for (const row of browser.querySelectorAll('[role="treeitem"]')) {
      const rowKey = row.getAttribute('data-row-key')
      if (row.hasAttribute('aria-expanded') || rowKey?.startsWith('workspace:')) continue
      const id = sidebarSessionId(rowKey)
      if (id !== null) renderedIds.add(id)
      rows.push({ row, id })
    }
    const archivedFilter = archivedFilterOf(renderedIds, archived)
    const { hiddenIds, countedIds, hidesUnkeyedTitle, overflowFor } = mindmapSidebarVisibility(list, {
      currentId, blankSessions: mindmapBlankSessions, isFamily: isMindmapFamilySession, archived, archivedFilter,
    })
    const rowSig = []
    const unkeyedRows = []
    for (const item of rows) {
      const { row, id } = item
      let matched = hiddenIds.has(id)
      if (id === null) {
        unkeyedRows.push(row)
        const titleSpan = row.querySelector('span[class*="title"]')
        // A provisional New Session has a localized label and no time cell.
        const blank = titleSpan !== null && row.getAttribute('aria-selected') === 'true'
          && row.querySelector('span[class*="time"]') === null
        matched = blank ? hiddenIds.has(currentId) && list.byId[currentId]?.blank === true
          : hidesUnkeyedTitle(titleSpan?.textContent?.trim())
      }
      item.matched = matched
      rowSig.push(`${id ?? ''}\u0001${matched ? 1 : 0}\u0001${row.classList.contains('dsh-ws-mindmap-hidden-row') ? 1 : 0}`)
    }
    /* Current overflow-button texts: a foreign (harness) button rewrite shows
       up here and forces the count pass even when rows/sessions look unchanged. */
    const buttons = [...browser.querySelectorAll('button[aria-expanded][data-row-key^="overflow:"]')]
    const buttonTextSig = buttons
      .map(button => `${button.getAttribute('data-row-key')}\u0001${button.getAttribute('aria-expanded')}\u0001${button.textContent ?? ''}`)
      .join('\u0004')
    const workspaces = getWorkspaces?.() ?? []
    const wsSig = workspaces
      .map(w => `${w.workspaceId ?? ''}\u0001${(w.sessionIds ?? []).map(String).sort().join('\u0003')}`)
      .join('\u0002')
    const signature = [
      [...hiddenIds].join('\u0002'), [...countedIds].join('\u0002'), wsSig,
      rowSig.join('\u0002'), buttonTextSig, archivedFilter,
    ].join('\u0003')
    /* Identical inputs → the DOM already reflects the desired state: skip
       every write (class toggles, count patches) and the per-group pass. */
    if (signature === lastSignature) return
    lastSignature = signature
    /* Use the button's own workspace key, not a possibly duplicated group
       title or the first enclosing section that happens to have a button. */
    const buttonKeys = []
    const overflow = new Map()
    const addGroup = (key, ids) => {
      const { allHidden, hiddenFolded } = overflowFor(ids, renderedIds)
      if (allHidden) buttonKeys.push(key)
      overflow.set(`overflow:${key}`, hiddenFolded)
    }
    const accounted = new Set(workspaces.flatMap(workspace => (workspace.sessionIds ?? []).map(String)))
    for (const workspace of workspaces) {
      const workspaceId = String(workspace?.workspaceId ?? '')
      if (workspaceId === '') continue
      addGroup(workspaceId, workspace.sessionIds ?? [])
    }
    addGroup('', list.ids.filter(id => !accounted.has(String(id))))
    publishHiddenRows(hiddenRowsCss(hiddenIds, buttonKeys))
    for (const decision of rows) {
      decision.row.classList.toggle('dsh-ws-mindmap-hidden-row', decision.matched)
    }
    /* The Harness's own `sessions.expand` number is the baseline: it already
       reflects the archived filter and the session watermark (how many rows the
       group keeps folded). This hider only subtracts the rows IT hides that the
       Harness still counts — hidden sessions that are not rendered at all.
       Hidden rendered rows are already outside that baseline. */
    for (const button of buttons) {
      const hiddenUnrendered = overflow.get(button.getAttribute('data-row-key'))
      // Without row identity we cannot distinguish a folded row from an
      // already rendered one. Keep the original count and access path.
      if (!hiddenUnrendered || button.getAttribute('aria-expanded') === 'true'
          || unkeyedRows.some(row => button.parentElement?.contains(row))) {
        button.classList.remove('dsh-ws-mindmap-no-overflow')
        restoreButtonText(button)
        continue
      }
      /* `base` is the Harness's own number: its last captured text, else the text
         this element currently shows — never a value this pass wrote itself. */
      const base = harnessTextOf(button)
      const baseNumber = base.match(/\d+/)
      if (baseNumber === null) {
        button.classList.remove('dsh-ws-mindmap-no-overflow')
        restoreButtonText(button)
        continue
      }
      const remaining = Number(baseNumber[0]) - hiddenUnrendered
      if (remaining > 0) {
        button.classList.remove('dsh-ws-mindmap-no-overflow')
        /* The button's only number is the count — swap it in place, keeping the
           baseline so a later restore writes the real count back. */
        const written = base.replace(/\d+/, String(remaining))
        /* No single text node to patch in place: leave the Harness's label alone
           rather than replacing React's child (module header). */
        if (!writeButtonText(button, written)) { restoreButtonText(button); continue }
        patchedButtons.set(button, { base, written })
      } else {
        button.classList.add('dsh-ws-mindmap-no-overflow')
        restoreButtonText(button)
      }
    }
  }
  /* A Harness expand click raises its watermark by five RAW rows; when those five
     are rows this hider hides, nothing appears on screen and the user has to click
     through every hidden row to reach a real session. Follow the click with the
     same clicks — one per frame, bounded by the Harness's own folded-row count —
     until a row is actually visible (or the Harness shows its collapse label, the
     button vanished, or the count is exhausted). Only user clicks start it: the
     generated clicks are untrusted and must not re-enter. */
  let advanceToken = 0
  /* Rows the user can actually see: census-hidden rows carry display:none from the
     sheet, and a detached/animated row has no client rects, so rects are the test. */
  const visibleSessionRows = (section) => {
    let visible = 0
    for (const row of section.querySelectorAll('[role="treeitem"][data-row-key^="session:"]')) {
      if (row.getClientRects().length > 0) visible += 1
    }
    return visible
  }
  const advanceOverflow = (button, section, left, token) => {
    if (token !== advanceToken || left <= 0) return
    if (!button.isConnected || !section.isConnected) return
    /* Hidden by the census (nothing left this hider would reveal) or expanded. */
    if (button.getClientRects().length === 0) return
    if (button.getAttribute('aria-expanded') === 'true') return
    const before = visibleSessionRows(section)
    button.click()
    window.requestAnimationFrame(() => {
      if (token !== advanceToken || !button.isConnected) return
      if (button.getAttribute('aria-expanded') === 'true') return
      if (visibleSessionRows(section) > before) return
      advanceOverflow(button, section, left - 1, token)
    })
  }
  const startOverflowAdvance = (button) => {
    const section = button.parentElement
    if (section === null) return
    const folded = Number((harnessTextOf(button).match(/\d+/) ?? [])[0] ?? 0)
    const limit = Math.max(1, Math.min(OVERFLOW_ADVANCE_MAX, Math.ceil(folded / OVERFLOW_ROWS_PER_CLICK) + 1))
    const before = visibleSessionRows(section)
    const token = ++advanceToken
    /* The user's own click is handled by the Harness first; only a batch with no
       visible row needs the follow-up clicks. */
    window.requestAnimationFrame(() => {
      if (token !== advanceToken || !button.isConnected) return
      if (button.getAttribute('aria-expanded') === 'true') return
      if (visibleSessionRows(section) > before) return
      advanceOverflow(button, section, limit - 1, token)
    })
  }
  const onClickCapture = (event) => {
    if (!event.isTrusted) return
    const target = event.target instanceof Element
      ? event.target.closest('button[data-row-key^="overflow:"]')
      : null
    /* Any other user click supersedes a running advance. */
    if (target === null || target.closest(REGION) === null) { advanceToken += 1; return }
    if (target.getAttribute('aria-expanded') === 'true') { advanceToken += 1; return }
    startOverflowAdvance(target)
  }
  /* Whether a mutation batch ADDS session rows or overflow buttons — the
     expand/collapse case. These appear only when the user expands a group (rows)
     or collapses it (button); hiding / count patches must run BEFORE the browser
     paints them, or the 400 ms throttle leaves rows visible for a flash. */
  const addsHiderNodes = (records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 && node.nodeType !== 11) continue
        if (node.matches?.('[role="treeitem"],button[aria-expanded]') === true
          || node.querySelector?.('[role="treeitem"],button[aria-expanded]') !== null) return true
      }
    }
    return false
  }
  /* Whether a mutation batch REWROTE a session row's class attribute. The
     harness re-renders rows through React, and React owns each row's className:
     when a hidden family row becomes (or stops being) the CURRENT session, the
     selected-class toggle rewrites the whole class list and wipes
     dsh-ws-mindmap-hidden-row. Only class writes ON the row element itself can
     do that, so the filter matches the row exactly — panel buttons and the
     overflow button (constant className in the harness) never match, and this
     hider's own toggles re-enter here once and settle on an identical signature. */
  const rewritesSessionRow = (records) => {
    for (const record of records) {
      if (record.type !== 'attributes') continue
      const target = record.target
      if (target instanceof Element && target.matches('[role="treeitem"]')) return true
    }
    return false
  }
  /* Time throttle: the observer fires per DOM mutation; one scan per throttle
     window keeps hiding fresh without global jank. The slot may be re-created by
     the harness WITHOUT a body-direct childList change (deep subtree
     replacement, invisible to the body guard), so re-anchor here inside the
     throttled callback — a stale slot must never leave the hider dead. */
  const schedule = (records) => {
    /* Record the Harness's own count text first: a batch can carry both the row
       insertion and the button's characterData, and the scan must read the new
       baseline, not the one from before the commit. */
    const ownRecords = records !== undefined && records.length > 0 ? captureButtonTexts(records) : null
    if (records !== undefined && records.length > 0 && addsHiderNodes(records)) {
      /* Expansion/collapse: scan synchronously — the observer callback runs
         at the microtask checkpoint, before paint, so rows are hidden before
         the first frame (no flash). A pending throttled scan is superseded. */
      if (timer !== 0) { clearTimeout(timer); timer = 0 }
      apply()
      return
    }
    if (records !== undefined && records.length > 0 && rewritesSessionRow(records)) {
      /* Row-class rewrite (React wiped our hidden class): re-hide within the
         same animation frame, BEFORE the next paint — the wiped row is never
         painted visible, unlike a 400 ms throttled scan. Coalesced to one
         scan per frame; apply() reads the current DOM, so a coalesced scan
         that follows further rewrites still lands on the final state. */
      if (timer !== 0) { clearTimeout(timer); timer = 0 }
      if (frame === 0) {
        frame = window.requestAnimationFrame(() => {
          frame = 0
          ensureObserved()
          apply()
        })
      }
      return
    }
    if (timer !== 0) return
    /* Mutation filter (header): scan only when the batch can change hiding state
       (a row or overflow button touched). Registry pushes (no records) always scan. */
    if (records !== undefined && records.length > 0 && !mutatesHiderState(records, ownRecords)) return
    const wait = Math.max(0, MINDMAP_HIDER_THROTTLE_MS - (Date.now() - lastRun))
    timer = window.setTimeout(() => { timer = 0; ensureObserved(); apply() }, wait)
  }
  /* Observe ONLY the sidebar workspaces slot (the hider only touches rows there),
     so chat streaming churn no longer schedules scans. The slot may be re-created
     by the harness, so a body-level childList guard re-anchors the observer when
     it is replaced (or first appears — until then the observer falls back to
     body, whose subtree mutations cover the slot's creation). */
  let observedTarget = null
  const ensureObserved = () => {
    const target = document.querySelector('[data-slot="sidebar.workspaces"]') ?? document.body
    if (observedTarget === target) return
    observer.disconnect()
    observedTarget = target
    /* Class attributes are watched for the row-rewrite path above: React wiping
       dsh-ws-mindmap-hidden-row emits NO childList record. */
    observer.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-row-key'], characterData: true })
  }
  const observer = new MutationObserver(schedule)
  /* Guard: re-anchor ONLY when the observed target was actually replaced
     (disconnected) — plain body churn (portals, toasts, dialogs) does zero work,
     and the slot's own creation/replacement is one of these mutations. */
  const guardObserver = new MutationObserver(() => {
    if (observedTarget === null || !observedTarget.isConnected) {
      ensureObserved()
      /* A replaced slot arrives with no hidden classes and an unpatched count;
         re-anchoring alone would leave the fresh DOM stale until the next
         unrelated mutation (the archived-filter switch replaces the list and
         then goes quiet). Re-apply against the new target now. */
      apply()
    }
  })
  guardObserver.observe(document.body, { childList: true })
  ensureObserved()
  /* Capture phase: read the visible rows BEFORE the Harness processes the click,
     then follow it with bounded clicks when the batch revealed nothing visible. */
  document.addEventListener('click', onClickCapture, true)
  const unsubscribe = mindmapRegistry.subscribe(schedule)
  apply()
  return () => {
    observer.disconnect()
    guardObserver.disconnect()
    document.removeEventListener('click', onClickCapture, true)
    /* Cancel any running advance: the button it clicks may be about to vanish. */
    advanceToken += 1
    unsubscribe()
    if (timer !== 0) { clearTimeout(timer); timer = 0 }
    if (frame !== 0) { window.cancelAnimationFrame(frame); frame = 0 }
    /* Restore every touched row so hot reload / uninstall cannot leave the
       hidden class stuck on the DOM. */
    const browser = document.querySelector('[data-slot="sidebar.workspaces"]')
    if (browser !== null) {
      for (const row of browser.querySelectorAll('[role="treeitem"].dsh-ws-mindmap-hidden-row')) {
        row.classList.remove('dsh-ws-mindmap-hidden-row')
      }
      for (const button of browser.querySelectorAll('button[data-row-key^="overflow:"]')) {
        button.classList.remove('dsh-ws-mindmap-no-overflow')
        restoreButtonText(button)
      }
    }
    /* And the published sheet, for the same reason: a stale one would hide rows
       nothing owns any more, and no scan would ever clear it. */
    hiddenRowsSheet.dispose()
  }
}

/* Sessions the user has converted to a mind map this app session. The doc
   index refreshes only every 30 s, so right after a conversion `isMember` is
   still false: without this set the button would re-offer the convert dialog.
   Entries are pruned when the registry catches up (see MindmapHeaderButton),
   so the set only ever holds in-flight conversions. */
export const mindmapConvertedSessions = new Set()

/* BLANK sessions this plugin created for a mind map (root-node new-session / the
   blank-card menu — every caller funnels through mindmapActions.createSession).
   The registry learns them as doc branches only after the doc write + index
   refresh, but the harness renders the CURRENT blank session immediately as a
   provisional New Session row; without this set that row would stay visible
   during the adoption window. The hider prunes entries once the registry
   knows the branch (or the session vanished / got archived after a failed
   doc write), so the set only ever holds in-flight creations. Sessions the
   user creates with the sidebar's own plus button never enter this set and
   stay visible — the two are deliberately distinct. */
export const mindmapBlankSessions = new Set()
