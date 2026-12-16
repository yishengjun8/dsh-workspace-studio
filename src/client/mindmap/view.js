import { createElement as h, Fragment, useRef, useState, useEffect, useLayoutEffect, useMemo, useCallback, memo, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { clampMountBulge, CONTEXT_MENU_WIDTH, MINDMAP_LOAD_TIMEOUT_MS, MINDMAP_ROW_GAP, MINDMAP_SLOW_LOAD_MS, MINDMAP_SORT_CLICK_GUARD_MS, MINDMAP_SORT_EDGE, MINDMAP_SORT_PAN_SPEED, MINDMAP_SORT_THRESHOLD, MINDMAP_SUMMARY_DEFAULT_LENGTH, MINDMAP_SUMMARY_MAX_LENGTH, MINDMAP_SUMMARY_MIN_LENGTH, MINDMAP_SUMMARY_SESSION_DEFAULT_LENGTH, MINDMAP_SUMMARY_SESSION_MAX_LENGTH, MINDMAP_SUMMARY_SESSION_MIN_LENGTH, MINDMAP_SYNC_MS } from '../constants.js'
import { translate } from '../locale/index.js'
import { dismissesMenuOnScroll } from '../menu-dismiss.js'
import { shouldSkipPoll } from '../poll-gate.js'
import { styles } from '../styles.js'
import { regenerateAllMindmapSummaries, regenerateAllSessionSummaries, regenerateMindmapSummary, summarizeMindmapSession } from '../api.js'
import { mindmapRegistry, readMindmapLastSession, removeMindmapLastSession, useMindmapDocHandoff, writeMindmapLastSession } from './registry.js'
import { useMindmapSummaryModels } from '../hooks/mindmap-summary-models.js'
import { mindmapApplyFoldIntent, mindmapBranchSessionIds, mindmapCardClickAction, mindmapClip, mindmapDeletePlan, mindmapDocFingerprint, mindmapDocKey, mindmapDocLayout, mindmapDocSessionKey, mindmapDocStructureFingerprint, mindmapEmptyKey, mindmapFoldedRunOf, mindmapGradientId, mindmapMoveTopLevelOrder, mindmapReorderTopSessions, mindmapStreamPalette, mindmapTopLevelGroups, mindmapTopLevelOrder, normalizeMindmapWorkspacePath, useMindmapSessionView } from './helpers.js'
import { MindMapCard, MindMapFoldedCard, MindMapRootNode, MindMapSessionHead } from './cards.js'
import { mindmapConvertedSessions } from './hider.js'
import { MindMapToolbar } from './toolbar.js'
import { MindMapDialogs } from './dialogs.js'
import { useMindmapNotices } from './hooks/notices.js'
import { useMindmapViewport } from './hooks/viewport.js'

/* Monotonic suffix for client-created session ids: `Date.now()` alone could
   mint the same id twice in one millisecond (a React key collision). */
let mindmapClientSessionSeq = 0
/* Stable empty family for the memo below (a fresh [] per render would defeat
   the identity-keyed family-string cache in useMindmapSessionView). */
const EMPTY_FAMILY_IDS = []
/* Stable empty drag-source set (a fresh Set per render would defeat the per-card prop reuse). */
const EMPTY_SESSION_IDS = new Set()

/* The docked mind map: a persisted turn tree (flat session list)
   rendered from the doc, with pan/zoom and per-card forking. Rendered as a
   preview tab (dsh-ws-preview); card clicks switch the right-side chat. */

export function MindMapView({ sessionId, useSessions, loadDoc, saveDoc, syncDoc, deleteDoc, forkAt, createSession, listWorkspaces, openSession, renameSession, renameDoc, archiveSession, settingsStore, onDocGone, onFreshConsumed, onRootChange, onTitleChange, freshDock }) {
  const settings = useSyncExternalStore(settingsStore.subscribe, settingsStore.getSnapshot)
  const [phase, setPhase] = useState({ status: 'loading' })
  /* Manual retry for a failed load: the load effect's deps are sessionId-only,
     so a phase change alone cannot re-trigger it — an epoch bump forces a
     re-run (rootId is null while phase is 'error'). */
  const [loadEpoch, setLoadEpoch] = useState(0)
  const retryLoad = useCallback(() => { setLoadEpoch(epoch => epoch + 1) }, [])
  /* A load that is still pending after MINDMAP_SLOW_LOAD_MS adds one explanatory
     line: the first open of a large map reconciles every session log (measured
     tens of seconds), so an unexplained spinner reads as "the map never loads". */
  const [slowLoad, setSlowLoad] = useState(false)
  useEffect(() => {
    if (phase.status !== 'loading') {
      setSlowLoad(false)
      return undefined
    }
    let cancelled = false
    const timer = window.setTimeout(() => { if (!cancelled) setSlowLoad(true) }, MINDMAP_SLOW_LOAD_MS)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [phase.status])
  const [doc, setDoc] = useState(null)
  const [rootId, setRootId] = useState(null)
  // Latest root id as a ref: applySync guards against THIS (never the closure
  // rootId) so a pre-switch sync can't apply the previous family's doc.
  const rootIdRef = useRef(null)
  rootIdRef.current = rootId
  /* Current doc as a ref: async continuations (regenerateSummary) must build
     optimistic updates from the LATEST doc, not the render-time closure. */
  const docRef = useRef(null)
  docRef.current = doc
  /* The session shown in the chat (the `sessionId` prop) as a ref: the head card's
     stable hover-action callbacks must not change identity when the prop changes
     (every memoized head card would re-render), yet the archive confirm needs to know
     whether the archived session is the open one (its "current session" warning). */
  const sessionIdRef = useRef(sessionId)
  sessionIdRef.current = sessionId
  /* Doc family ids, kept current before the narrowed sessions subscription
     below runs and memoized per (doc, rootId) so useMindmapSessionView can key
     its family-string by array identity. */
  const familyIds = useMemo(() => doc === null || rootId === null
    ? EMPTY_FAMILY_IDS
    : [...new Set([String(rootId), ...(doc.sessions ?? []).map(s => String(s?.sessionId))])],
  [doc, rootId])
  const familyIdsRef = useRef(familyIds)
  familyIdsRef.current = familyIds
  const list = useMindmapSessionView(useSessions, familyIdsRef)
  /* Document hand-off for forks made OUTSIDE this view (the harness chat's own
     branch button): the fork watch adopts the child on the Host and delivers
     the resulting document here (see the apply effect after the sync effects). */
  const handoff = useMindmapDocHandoff(rootId)
  const loadDocRef = useRef(loadDoc)
  loadDocRef.current = loadDoc
  const saveDocRef = useRef(saveDoc)
  saveDocRef.current = saveDoc
  const syncDocRef = useRef(syncDoc)
  syncDocRef.current = syncDoc
  const deleteDocRef = useRef(deleteDoc)
  deleteDocRef.current = deleteDoc
  const forkAtRef = useRef(forkAt)
  forkAtRef.current = forkAt
  const createSessionRef = useRef(createSession)
  createSessionRef.current = createSession
  const listWorkspacesRef = useRef(listWorkspaces)
  listWorkspacesRef.current = listWorkspaces
  const openSessionRef = useRef(openSession)
  openSessionRef.current = openSession
  /* True only when THIS mount was created by a dock request (the explorer marks
     freshly docked tabs): restoreLastSession must fire only for a deliberate open,
     never for a tab restored from the shared snapshot on a session switch. */
  const freshDockRef = useRef(freshDock)
  freshDockRef.current = freshDock
  /* Consumes the fresh flag at the host once this mount captured it (see the
     mount effect below): a later remount must never replay restoreLastSession
     off a stale fresh=true. */
  const onFreshConsumedRef = useRef(onFreshConsumed)
  onFreshConsumedRef.current = onFreshConsumed
  /* Every map-internal selection change funnels through here: openSession
     switches the right-side chat AND moves the current highlight (its wrapper
     calls setSession). Recording the landing session here keeps the last
     clicked card remembered per root (rootIdRef read at call time so a family
     switch writes under the current root). */
  /* Synchronous mirror of the last-selected session: writeMindmapLastSession
     persists through Web Locks (async), so a same-tick restoreLastSession
     could read the PREVIOUS selection from localStorage and bounce the chat
     back to the old branch. The ref is the same-tick source of truth;
     localStorage remains the cross-reload source. Reset on a family switch. */
  const lastSelectedRef = useRef(null)
  const switchToSession = useCallback((id) => {
    const target = String(id)
    lastSelectedRef.current = target
    openSessionRef.current(target)
    if (rootIdRef.current !== null) writeMindmapLastSession(String(rootIdRef.current), target)
  }, [])
  /* Land the chat + highlight on the target session in ONE switch: the remembered
     session when it still exists in the loaded doc, the root otherwise. Called only
     after a load/open where the doc is authoritative — the sidebar entry no longer
     pre-switches the chat to the root (see openMindmapSession). */
  const restoreLastSession = useCallback((loadedDoc, loadedRoot) => {
    const remembered = lastSelectedRef.current ?? readMindmapLastSession(String(loadedRoot))
    const target = remembered !== null
      && (loadedDoc?.sessions ?? []).some(s => String(s?.sessionId) === remembered)
      ? remembered
      : String(loadedRoot)
    lastSelectedRef.current = target
    openSessionRef.current(target)
  }, [])
  const renameSessionRef = useRef(renameSession)
  renameSessionRef.current = renameSession
  const renameDocRef = useRef(renameDoc)
  renameDocRef.current = renameDoc
  const archiveSessionRef = useRef(archiveSession)
  archiveSessionRef.current = archiveSession
  const menuRef = useRef(null)
  const mountedRef = useRef(true)
  /* The map is a preview tab: its close paths must tell the explorer to drop the tab. Read at
     call time so async continuations always see the latest callback. */
  const onDocGoneRef = useRef(onDocGone)
  onDocGoneRef.current = onDocGone
  /* The map's own title (doc.rootTitle) reported to the explorer so the tab name follows the
     doc — a dock with an unknown title (fresh conversion) or a root rename self-corrects it. */
  const onTitleChangeRef = useRef(onTitleChange)
  onTitleChangeRef.current = onTitleChange
  /* Re-anchor callback (host): moves the open family's body key, tab and persisted snapshot to
     the new root. Read at call time; the host function is stable across renders. */
  const onRootChangeRef = useRef(onRootChange)
  onRootChangeRef.current = onRootChange
  /* Move the OPEN family to a new root in ONE synchronous step: the host body/tab/snapshot and the
     registry alias migrate together, so the preview column flips its React key once, already
     carrying the docked map tab — no empty strip, and the body's portal container identity never
     changes. The Host leaves an alias stub at the retired root, so in-flight reads under the old id
     still resolve to the moved document. `familyIds` lets the registry resolve every member
     immediately (the session set that is already in memory, not the stale index). */
  const reanchorTo = useCallback((nextRoot) => {
    const target = String(nextRoot)
    const previous = rootIdRef.current
    if (previous !== null && previous !== undefined && String(previous) !== target) {
      const familyIds = [target, ...(docRef.current?.sessions ?? [])
        .map(session => session?.sessionId)
        .filter(id => id !== undefined && id !== null)
        .map(String)]
      onRootChangeRef.current?.(String(previous), target, docRef.current?.rootTitle, familyIds)
    }
    rootIdRef.current = target
    setRootId(target)
  }, [])
  const lastFingerprintRef = useRef('')
  const savingRef = useRef(0)
  /* Counter (not a boolean): every doc-writing operation increments it on
     entry and decrements in its finally, so the sync guard stays armed until
     the LAST writer settles — a boolean cleared by the first finisher let a
     periodic sync slip through and roll back its optimistic update. */
  /* Monotonic counter bumped at the start of every local doc write (fork / delete /
     archive / rename). A periodic sync issued BEFORE such a write can resolve AFTER it
     completes and apply a stale doc that momentarily wipes the optimistic card; the sync
     effects capture this counter at issue time and drop any response that is no longer
     current (the next periodic sync re-fetches and stays consistent). */
  const localWriteSeqRef = useRef(0)
  /* ---- fold/unfold write QUEUE (see queueFoldIntent/toggleFold below) ----
     A fold pill click must NEVER be dropped: the old implementation returned on
     the shared forkingRef gate while a write was in flight (which read as
     "点了折叠没反应，等一下才能再点"), and since folding merges the card into the
     previous folded run the NEXT card slides under the pointer — the dropped
     click is exactly the one the user makes. Clicks queue as intents; the drain
     composes them onto the optimistic doc and writes them coalesced once the gate
     frees.
     `foldQueueRef`: intents not yet APPLIED — they wait only while a structural
     write (fork/delete/archive/select) owns the doc, since applying them onto a
     doc that may still roll back would persist a failed change.
     `foldWritingRef`: this drain is the doc-write owner (it also holds
     `forkingRef`, so structural writers cannot interleave their RMW).
     `foldAckRef`: the last doc the Host accepted (rollback target; null = seed
     from the next batch's doc). `foldIntentRef`: the last applied intent, for the
     settle notice. */
  const foldQueueRef = useRef([])
  const foldWritingRef = useRef(false)
  const foldAckRef = useRef(null)
  const foldIntentRef = useRef(null)
  const drainFoldRef = useRef(null)
  /* Single-flight gate for THIS body's Host reads (periodic sync, run-edge sync,
     empty-phase probe). The Host runs mind-map work under a per-root lock and one
     family refresh costs seconds, so the 2.5 s poll stacked a dozen requests behind
     it and the user's sidebar click died at its request timeout ("the map never
     loads"). At most ONE request per body may be in flight; a response that never
     settles cannot wedge the poll because the gate reopens after the longest
     request timeout. Declared before every effect that reads it in a deps array, so
     no deps evaluation hits the binding before initialization. */
  const readInFlightRef = useRef(false)
  const readStartedAtRef = useRef(0)
  const beginRead = useCallback(() => {
    if (readInFlightRef.current && Date.now() - readStartedAtRef.current <= MINDMAP_LOAD_TIMEOUT_MS) return false
    readInFlightRef.current = true
    readStartedAtRef.current = Date.now()
    return true
  }, [])
  const endRead = useCallback(() => { readInFlightRef.current = false }, [])
  /* Synchronous gate for in-flight fork writes: the `forking` STATE guard only
     appears after a re-render, so a same-tick second trigger would pass it and
     fork twice (the loser's child gets adopted back as a duplicate branch). */
  const forkingRef = useRef(false)
  const [forking, setForking] = useState(false)
  const [forkError, setForkError] = useState(null)
  const [menu, setMenu] = useState(null)
  /* Clamp the mounted context menu inside the viewport with its REAL box: the
     static innerHeight-92 / width-176 reserves under-estimate every menu (the
     wide root menu reaches 420px/280px), so a menu opened near the window's
     bottom/right edge would clip its bottom items (delete/archive). */
  useLayoutEffect(() => {
    const el = menuRef.current
    if (el === null || menu === null) return undefined
    const rect = el.getBoundingClientRect()
    const left = Math.max(4, Math.min(menu.x, window.innerWidth - rect.width - 4))
    const top = Math.max(4, Math.min(menu.y, window.innerHeight - rect.height - 4))
    if (Math.round(left) !== Math.round(rect.left)) el.style.left = `${left}px`
    if (Math.round(top) !== Math.round(rect.top)) el.style.top = `${top}px`
    return undefined
  }, [menu])
  const [renameTarget, setRenameTarget] = useState(null)
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState(null)
  const [archiveTarget, setArchiveTarget] = useState(null)
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [archiveError, setArchiveError] = useState(null)
  /* Type-"yes" gate for archiving the whole map: the confirm button stays
     disabled until the user manually types "yes" (double insurance). */
  const [archiveConfirmText, setArchiveConfirmText] = useState('')
  /* Archiving ONE session branch (right-click a session head): archives the
     session + its whole subtree and removes it from the doc. */
  const [archiveBranchTarget, setArchiveBranchTarget] = useState(null)
  const [archiveBranchBusy, setArchiveBranchBusy] = useState(false)
  const [archiveBranchError, setArchiveBranchError] = useState(null)
  /* Busy mirror for the STABLE card callbacks below (they cannot depend on this
     state without losing their identity on every dialog open/close). */
  const archiveBranchBusyRef = useRef(false)
  archiveBranchBusyRef.current = archiveBranchBusy
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState(null)
  /* Toolbar regenerate confirm dialog, shared by both batches: { mode, count }
     where mode 'cards' = regenerate every CARD summary (turns to process) and
     'sessions' = regenerate every SESSION summary (sessions to process). */
  const [regenerateAllTarget, setRegenerateAllTarget] = useState(null)
  const [regenerateAllBusy, setRegenerateAllBusy] = useState(false)
  const [regenerateAllError, setRegenerateAllError] = useState(null)
  /* Summarize-session state: the session whose Host job is still being waited on
     (`{ id, baseline, seen }` — see the waiting effect below), the session whose
     synchronous request is in flight, and the Host-reported set of sessions
     whose session summary is pending/running. No result dialog: the card shows
     the outcome. */
  const [sessionSummaryWaiting, setSessionSummaryWaiting] = useState(null)
  const [sessionSummaryBusyId, setSessionSummaryBusyId] = useState(null)
  /* Busy / waiting mirrors for the stable head-card summarize callback (same
     reason as archiveBranchBusyRef above) — but deliberately NOT per-render
     mirrors: the queue gate below must be same-tick accurate, and a mirror
     assigned on every render would clobber the synchronous write that a request
     makes at its start. Both refs are written ONLY at their transitions:
     runSummarizeSession sets busy, the waiting branch sets waiting, the settle /
     timeout / landed-summary paths clear them. */
  const sessionSummaryBusyIdRef = useRef(null)
  const sessionSummaryWaitingRef = useRef(null)
  /* Sessions whose "summarize this session" click arrived while another session summary was
     still running (or still waiting on its card summaries): a FIFO drained one entry at a time
     by the effect further down. Without it the click was dropped silently, because only ONE
     summarize-session request may be in flight (the Host runs it synchronously on the request
     thread and parallel calls on the same provider interfere). */
  const [sessionSummaryQueue, setSessionSummaryQueue] = useState([])
  const sessionSummaryQueueRef = useRef([])
  const [sessionSummarizing, setSessionSummarizing] = useState([])
  /* Live-turn info from the latest sync payload: one { sessionId, turn,
     question } per doc-family session with a turn in flight — drives the
     streaming cards. */
  const [live, setLive] = useState([])
  /* Turns currently generating an AI summary: the Host reports its background
     queue per sync, and manual regenerations are tracked locally. */
  const [summarizing, setSummarizing] = useState([])
  const [manualSummarizing, setManualSummarizing] = useState([])
  /* Key of the card under the pointer (undefined when none): drives the hover
     ancestor trace — the same highlight as the selected card's chain, rendered
     additively on top of the selection trace. */
  const [hoverKey, setHoverKey] = useState(undefined)
  /* Top-level session drag sort: the ACTIVE drag/candidate lives in a ref (pointer-frequency
     updates must not re-render the canvas); the state below only mirrors the source session
     id so its whole branch dims. */
  const [sortDragSourceId, setSortDragSourceId] = useState(null)
  const sortDragRef = useRef(null)
  const sortDragCancelRef = useRef(null)
  const lastSortDragEndRef = useRef(0)
  /* The folded runs currently temporarily expanded (peek): a pure view state —
     the folded attribute is not changed. Clicking a folded card peeks that
     run; the blank-area menu folds all peeked runs back or peeks every folded
     run; a doc change that dissolves a run clears it too. Keyed
     `${sessionId}:${firstSeq}`. */
  const [peekedRuns, setPeekedRuns] = useState(() => new Set())
  useEffect(() => {
    mountedRef.current = true
    /* Consume the fresh-dock flag exactly once, at this first mount: the ref
       above already captured the value, so clearing the host-side flag cannot
       change THIS mount's behavior — it only guarantees a later remount of
       the same body never replays restoreLastSession off a stale fresh=true. */
    if (freshDockRef.current === true) onFreshConsumedRef.current?.()
    return () => { mountedRef.current = false }
  }, [])
  /* Safety net for membership: every session the LOADED document carries belongs to this family
     from that moment on, even when it arrived through a path that did not note it explicitly
     (a sync adopting a foreign fork, a hand-off document). The write paths note the child
     synchronously before switching the chat; this effect just keeps the registry converged —
     noteMember is a no-op for members the index or an earlier note already knows. */
  useEffect(() => {
    if (doc === null || rootId === null) return
    mindmapRegistry.noteMembers(String(rootId), (doc.sessions ?? []).map(session => session?.sessionId))
  }, [doc, rootId])

  const notices = useMindmapNotices({ mountedRef })
  const layoutRef = useRef(null)
  const viewport = useMindmapViewport({ layoutRef })
  const { notice, showNotice, showNoticeError } = notices
  const { viewportRef, canvasRef, dragging, restoreView, startPan, movePan, endPan, resetView, refitIfUnfitted, getView, clientToWorld, panBy } = viewport


  /* Load the doc for the current session: the Host resolves a branch session
     to its root's doc, building & persisting a fresh doc (full-log split) on
     first access. */
  useEffect(() => {
    /* A session switch inside the loaded family only moves the current highlight and
       the right-side chat — the doc is identical, so reloading would rebuild the whole
       canvas for nothing. Only a session outside the family triggers a full reload. */
    if (rootId !== null && (String(sessionId) === String(rootId)
      || (doc?.sessions ?? []).some(s => String(s?.sessionId) === String(sessionId))
      || mindmapRegistry.rootOf(String(sessionId)) === String(rootId))) {
      setForkError(null)
      return undefined
    }
    /* A drag belongs to the document being replaced: cancel it before the family teardown
       (the drag effect will also clean up when phase flips to loading, but the overlay must
       not survive into the reset render). */
    sortDragCancelRef.current?.()
    let cancelled = false
    setDoc(null)
    setRootId(null)
    setLive([])
    setPhase({ status: 'loading' })
    setForkError(null)
    /* A different family loads: the same-tick selection mirror belongs to the
       previous family — restoreLastSession must fall back to localStorage
       (keyed by the NEW root) instead of reusing the old family's selection. */
    lastSelectedRef.current = null
    /* A different family loads: drop any hover from the previous map (a stale
       key matches no node anyway, but resetting keeps state honest).
       In-family switches skip this branch on purpose. */
    setHoverKey(undefined)
    /* A temporary expand (peek) belongs to the previous family's runs. */
    setPeekedRuns(new Set())
    /* Queued/optimistic fold writes belong to the previous family's doc: their
       session ids cannot match the new map, and the rollback target (foldAckRef)
       is the OLD doc. The load clears savingRef, so no drain can be running. */
    foldQueueRef.current = []
    foldAckRef.current = null
    foldIntentRef.current = null
    /* A manual regeneration belongs to the previous family's cards; the new
       family's in-flight list arrives with the load payload. */
    setManualSummarizing([])
    /* A pending session summary belongs to the previous family: its doc check
       would never match the new map, and the 5-minute timeout would misfire. */
    setSessionSummaryWaiting(null)
    setSessionSummaryBusyId(null)
    /* Dialogs / context menus belong to the previous family: a root replacement in
       ANOTHER tab can re-anchor this view's doc while one is open, and a stale
       archive-all dialog would then act on the NEW family (confirmArchiveAll re-reads
       docRef/rootIdRef at confirm time). Close them all on this full-reload branch. */
    setMenu(null)
    setRenameTarget(null)
    setDeleteTarget(null)
    setArchiveTarget(null)
    setArchiveBranchTarget(null)
    setRegenerateAllTarget(null)
    /* Switching to a DIFFERENT family (or a fresh doc): reset the view so the
       new map fits on load instead of inheriting the old transform (fittedRef
       was only ever set, never reset, so switches kept the old pan/zoom). */
    viewport.resetView()
    const id = String(sessionId)
    /* Defensive: a transient null/undefined sessionId (hero page, session
       switch) must never reach loadDoc as the literal 'undefined' — that would
       run a full GET for a nonexistent session and flash the empty state.
       Render the empty phase instead. */
    if (id === '' || id === 'undefined' || id === 'null') {
      setPhase({ status: 'empty' })
      return undefined
    }
    Promise.resolve(loadDocRef.current(id))
      .then((payload) => {
        const loaded = payload?.doc
        if (Array.isArray(payload?.warnings) && payload.warnings.length > 0) {
          /* The Host degraded a reconcile/adopt step (see refreshMindmapDocCore):
             the recorded doc is served; the next sync retries. Visible only in
             the console — the map itself opens normally. */
          console.warn('[workspace-studio] mindmap load warnings:', payload.warnings)
        }
        /* Root archived OUTSIDE the map (harness/sidebar): the Host answers
           { exists: false } and never builds a doc for an archived session —
           drop the tab immediately instead of flashing the empty state for a
           full probe interval (the empty-state poll does the same). */
        if (payload?.exists === false) {
          mindmapConvertedSessions.delete(id)
          if (cancelled) return
          /* The map is gone: the explorer drops the tab. */
          onDocGoneRef.current?.()
          return
        }
        if (loaded === null || loaded === undefined || (loaded.sessions ?? []).length === 0) {
          /* A failed/empty conversion must not leave the converted-set entry
             behind (the button would never re-offer the dialog). Delete even
             when the map was closed before the load settled (cancelled). */
          mindmapConvertedSessions.delete(id)
          if (cancelled) return
          setPhase({ status: 'empty' })
          return
        }
        if (cancelled) return
        setRootId(loaded.rootSessionId)
        setDoc(loaded)
        onTitleChangeRef.current?.(typeof loaded.rootTitle === 'string' ? loaded.rootTitle : '')
        lastFingerprintRef.current = mindmapDocFingerprint(loaded)
        setSummarizing(Array.isArray(payload?.summarizing) ? payload.summarizing : [])
        setSessionSummarizing(Array.isArray(payload?.sessionSummarizing) ? payload.sessionSummarizing : [])
        setPhase({ status: 'ready' })
        mindmapRegistry.markDirty()
        if (payload.created === true) showNotice(translate('mindmap.created'))
        /* Restore this map family's last selected session: the chat lands ONCE on
           the remembered session when it still exists in this doc (root fallback
           otherwise, keeping the "open on the first branch" default). Fresh-dock
           gated: a tab restored from the shared snapshot on a session switch must
           not yank the chat away from the session the user just clicked. */
        const loadedRoot = String(loaded.rootSessionId)
        if (id === loadedRoot && freshDockRef.current) restoreLastSession(loaded, loadedRoot)
      })
      .catch((error) => {
        /* Same rule as the empty path: a failed conversion must not leave the
           converted-set entry behind, even when the map closed early. */
        mindmapConvertedSessions.delete(id)
        if (cancelled) return
        setPhase({ status: 'error', message: error instanceof Error ? error.message : String(error) })
      })
    return () => { cancelled = true }
  }, [loadEpoch, sessionId])

  /* Empty-state refresh: with phase 'empty' neither sync effect can run (rootId
     is null), so poll loadDoc until the first completed turn converts the doc
     and cards appear without a reopen. The probe is cheap — a session without
     turns answers { exists: false } immediately. */
  useEffect(() => {
    if (phase.status !== 'empty') return undefined
    let cancelled = false
    const probe = () => {
      /* Same single-flight rule as the two sync effects: this probe issues a full
         GET, so a slow Host must not let 2.5 s ticks pile up behind it. */
      if (!beginRead()) return
      const id = String(sessionId)
      Promise.resolve(loadDocRef.current(id))
        .then((payload) => {
          if (cancelled) return
          if (Array.isArray(payload?.warnings) && payload.warnings.length > 0) {
            console.warn('[workspace-studio] mindmap load warnings:', payload.warnings)
          }
          /* Root archived OUTSIDE the map (harness/sidebar): the Host answers
             { exists: false } and never builds a doc for an archived session —
             drop the tab (like the sync path does) instead of polling forever. */
          if (payload?.exists === false) {
            mindmapConvertedSessions.delete(String(sessionId))
            onDocGoneRef.current?.()
            return
          }
          const loaded = payload?.doc
          if (loaded !== null && loaded !== undefined && (loaded.sessions ?? []).length > 0) {
            setRootId(loaded.rootSessionId)
            setDoc(loaded)
            onTitleChangeRef.current?.(typeof loaded.rootTitle === 'string' ? loaded.rootTitle : '')
            lastFingerprintRef.current = mindmapDocFingerprint(loaded)
            setSummarizing(Array.isArray(payload?.summarizing) ? payload.summarizing : [])
            setSessionSummarizing(Array.isArray(payload?.sessionSummarizing) ? payload.sessionSummarizing : [])
            setPhase({ status: 'ready' })
            mindmapRegistry.markDirty()
            if (payload.created === true) showNotice(translate('mindmap.created'))
            /* Same single-switch rule as the load path (fresh-dock gated): once
               the probe's conversion makes the doc authoritative, land the chat
               on the remembered session (root fallback). */
            if (String(sessionId) === String(loaded.rootSessionId) && freshDockRef.current) {
              restoreLastSession(loaded, String(loaded.rootSessionId))
            }
          }
        })
        .catch(() => { /* transient: keep polling */ })
        .finally(endRead)
    }
    const timer = window.setInterval(() => {
      if (shouldSkipPoll()) return
      probe()
    }, MINDMAP_SYNC_MS)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [beginRead, endRead, phase.status, restoreLastSession, sessionId, showNotice])

  /* Apply one sync payload: fold the refreshed doc (only when the structure
     changed) and keep the live-turn info for the streaming card (identity-
     compared so a static question does not re-render the map). */
  const applySync = useCallback((payload, root) => {
    /* Apply only when the request still matches the CURRENT family (rootIdRef, not the
       closure rootId) AND no mutation is in flight: after a family switch the closure rootId
       is stale (it would overwrite the fresh doc with the previous family's); during
       fork/delete/truncation savingRef is set, so a pre-write sync must not overwrite the
       optimistic doc (the next sync re-fetches and stays consistent). */
    if (!mountedRef.current || root !== rootIdRef.current || savingRef.current
      || sortDragRef.current?.phase === 'dragging') return
    /* A degraded reconcile/adopt on the Host (see refreshMindmapDocCore) is
       served to the client as warnings; the next sync retries. Console-only. */
    if (Array.isArray(payload?.warnings) && payload.warnings.length > 0) {
      console.warn('[workspace-studio] mindmap sync warnings:', payload.warnings)
    }
    /* Root archived outside the map (harness/sidebar): the Host answers
       { exists: false } — drop the tab instead of leaving a stale map. */
    if (payload?.exists === false) {
      onDocGoneRef.current?.()
      return
    }
    const next = payload?.doc
    /* Incremental sync responses (Host cache hit) carry doc: null — the document is
       unchanged, so keep the current copy and apply only the live/summarizing payloads
       below. A full doc still arrives on every signature change and once per Host TTL. */
    if (next !== null && next !== undefined) {
      const nextRoot = String(next.rootSessionId ?? '')
      if (nextRoot !== '' && nextRoot !== String(rootIdRef.current)) {
        /* The doc's anchor changed (another tab deleted/archived the root card → root
           replacement R1→R2 served through the alias stub). Re-anchor THIS page: the host
           body/tab/snapshot migrate with the registry alias, and if the chat was ON the
           retired root it follows the doc to the new one. fork/delete/archive writes are
           built with the current root id and the Host validates
           doc.rootSessionId === sessionId — a stale R1 would 400 every subsequent write. The
           doc itself is applied below (the fingerprint includes rootSessionId, so it cannot
           be skipped). */
        const retired = String(rootIdRef.current ?? '')
        reanchorTo(nextRoot)
        if (retired !== '' && String(sessionIdRef.current) === retired) switchToSession(nextRoot)
      }
      const fp = mindmapDocFingerprint(next)
      if (fp !== lastFingerprintRef.current) {
        /* The doc's SESSION SET changed (a branch was folded in or dropped, e.g. a
           fork child adopted by this very sync while the registry was stale): the
           sidebar index mirrors that set, so refresh it now instead of waiting for
           the 30 s poll — rootOf drives the preview key, the highlight and the hider. */
        if (mindmapDocSessionKey(next) !== mindmapDocSessionKey(docRef.current)) mindmapRegistry.markDirty()
        lastFingerprintRef.current = fp
        /* A server doc IS the server truth (this path only runs while no local
           write is in flight): drop the fold queue's rollback target so the next
           batch re-seeds it from the doc it actually starts from. */
        foldAckRef.current = null
        setDoc(next)
        onTitleChangeRef.current?.(typeof next.rootTitle === 'string' ? next.rootTitle : '')
      }
    }
    /* The live list is identity-compared so a static set of in-flight
       questions does not re-render the map on every sync. */
    const liveNext = Array.isArray(payload?.live) ? payload.live : []
    setLive(prev => {
      if (prev.length !== liveNext.length) return liveNext
      for (let i = 0; i < liveNext.length; i += 1) {
        const a = prev[i]
        const b = liveNext[i]
        if (a === null || a === undefined || b === null || b === undefined
          || String(a.sessionId) !== String(b.sessionId)
          || String(a.turn ?? '') !== String(b.turn ?? '')
          || String(a.question ?? '') !== String(b.question ?? '')) return liveNext
      }
      return prev
    })
    /* The in-flight summary list (Host's background queue): identity-compared
       like `live` so a static list does not re-render the map every sync. The
       Host sorts it, so order is stable. */
    const summarizingNext = Array.isArray(payload?.summarizing) ? payload.summarizing : []
    setSummarizing(prev => {
      if (prev.length !== summarizingNext.length) return summarizingNext
      for (let i = 0; i < summarizingNext.length; i += 1) {
        const a = prev[i]
        const b = summarizingNext[i]
        if (a === null || a === undefined || b === null || b === undefined
          || String(a.sessionId) !== String(b.sessionId)
          || Number(a.seq) !== Number(b.seq)) return summarizingNext
      }
      return prev
    })
    /* Sessions whose session summary is pending/running (Host-reported, sorted):
       drives the head card's summarizing status. Identity-compared the same way. */
    const sessionSummarizingNext = Array.isArray(payload?.sessionSummarizing) ? payload.sessionSummarizing : []
    setSessionSummarizing(prev => {
      if (prev.length !== sessionSummarizingNext.length) return sessionSummarizingNext
      for (let i = 0; i < sessionSummarizingNext.length; i += 1) {
        if (String(prev[i] ?? '') !== String(sessionSummarizingNext[i] ?? '')) return sessionSummarizingNext
      }
      return prev
    })
  }, [reanchorTo, switchToSession])

  /* The doc-family sessions currently running: a live streaming card attaches
     to EACH of their chains (regardless of which session the map is "on"), and
     every sync asks for their in-flight questions. Declared BEFORE the debounced
     effect below — its dependency array reads this binding at call time. */
  const runningFamilyIds = useMemo(() => {
    if (doc === null || rootId === null) return []
    const family = [...new Set([String(rootId), ...(doc.sessions ?? []).map(s => String(s?.sessionId))])]
    return family.filter(id => list.runningIds.has(id))
  }, [doc, list, rootId])
  const runningFamilyIdsRef = useRef([])
  runningFamilyIdsRef.current = runningFamilyIds
  /* Monotonic sync-issue id: the periodic (2.5 s) and the debounced (600 ms)
     sync can overlap, and without a sync-vs-sync guard an OLDER response
     arriving last would overwrite the newer one (momentary rollback until the
     next sync). Each issued sync captures the id; only the latest may apply. */
  const syncSeqRef = useRef(0)

  /* Periodic sync while mounted: fold new branch turns from the full logs so
     a branch completing a turn in the chat appears live. */
  useEffect(() => {
    if (rootId === null) return undefined
    const timer = window.setInterval(() => {
      if (shouldSkipPoll()) return
      if (savingRef.current || sortDragRef.current?.phase === 'dragging') return
      if (!beginRead()) return
      const root = rootIdRef.current ?? rootId
      /* A local doc write that starts after this sync is issued supersedes its response:
         applying it would momentarily wipe the optimistic card (the savingRef guard only
         covers the in-flight window), so drop any response that is no longer the latest. */
      const issuedSeq = localWriteSeqRef.current
      const issuedSync = syncSeqRef.current + 1
      syncSeqRef.current = issuedSync
      Promise.resolve(syncDocRef.current(root, runningFamilyIdsRef.current, undefined, summaryConfigRef.current))
        .then((payload) => {
          if (issuedSeq !== localWriteSeqRef.current || issuedSync !== syncSeqRef.current) return
          applySync(payload, root)
        })
        .catch(() => { /* transient sync failure: keep the current doc */ })
        .finally(endRead)
    }, MINDMAP_SYNC_MS)
    return () => { clearInterval(timer) }
  }, [applySync, beginRead, endRead, rootId])

  /* Sync shortly after the doc-family running state changes: a run start brings
     in-flight questions back quickly; a run end folds the just-completed turn (the map
     may show a different session than the one that ran). Debounced against streaming
     updates. While a local doc write (fork/delete/archive) is in flight the sync is
     DEFERRED and retried, never dropped — a run ending then would otherwise wait a full
     2.5 s interval before its completed turn folds into the doc. */
  useEffect(() => {
    if (rootId === null) return undefined
    let timer = 0
    const run = () => {
      if (!mountedRef.current) return
      if (savingRef.current || sortDragRef.current?.phase === 'dragging') {
        timer = window.setTimeout(run, 250)
        return
      }
      /* Same single-flight rule as the periodic poll: a run-edge sync that cannot
         be admitted is retried, never dropped, or a turn completing during a long
         refresh would wait for the next periodic tick. */
      if (!beginRead()) {
        timer = window.setTimeout(run, 250)
        return
      }
      const root = rootIdRef.current ?? rootId
      const issuedSeq = localWriteSeqRef.current
      const issuedSync = syncSeqRef.current + 1
      syncSeqRef.current = issuedSync
      Promise.resolve(syncDocRef.current(root, runningFamilyIdsRef.current, undefined, summaryConfigRef.current))
        .then((payload) => {
          if (issuedSeq !== localWriteSeqRef.current || issuedSync !== syncSeqRef.current) return
          applySync(payload, root)
        })
        .catch(() => { /* transient */ })
        .finally(endRead)
    }
    timer = window.setTimeout(run, 600)
    return () => { clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningFamilyIds, rootId])

  /* Apply a document handed over by the fork watch (an external fork: the harness
     chat's branch button). The watch already synced the family on the Host, so the
     branch is adopted and persisted; applying the document here is what makes the new
     card appear at once — the periodic poll cannot deliver it, because the Host sync
     cache answers an incremental `doc: null` for the unchanged signature the watch just
     settled. Only the DOC is applied: live/summarizing keep flowing through the normal
     sync path, so a streaming card is never interrupted. */
  useEffect(() => {
    const doc = handoff?.doc
    const sessionId = handoff?.sessionId
    if (rootId === null || doc === null || doc === undefined || sessionId === null || sessionId === undefined) return
    if (!mountedRef.current) return
    /* A local doc write (map fork / delete / archive) owns the document while
       it runs: the write also invalidates the Host sync cache, so the next
       periodic sync refetches the full document including this child. */
    if (savingRef.current > 0 || sortDragRef.current?.phase === 'dragging') return
    /* A doc re-anchored under another root (another tab replaced the root) is
       this view's own sync's business. */
    if (String(doc.rootSessionId ?? '') !== String(rootIdRef.current)) return
    /* The map's OWN fork already inserted this child optimistically (the same document
       also reached the disk by now): applying the handed-over document would drop the
       card, so the child's presence in the local document is the apply condition. It also
       makes a remount (fresh load that already carries the child) a no-op. */
    if ((docRef.current?.sessions ?? []).some(s => String(s?.sessionId) === String(sessionId))) return
    const fp = mindmapDocFingerprint(doc)
    if (fp === lastFingerprintRef.current) return
    lastFingerprintRef.current = fp
    setDoc(doc)
    onTitleChangeRef.current?.(typeof doc.rootTitle === 'string' ? doc.rootTitle : '')
  }, [handoff, rootId])

  /* The live streaming cards: every running doc-family session gets a live card
     appended to its own chain tail. The in-flight question arrives with the next
     sync payload; until then the card shows the streaming label. Declared BEFORE
     the layout memo that consumes them (use-before-declaration would throw TDZ). */
  const streamingCards = useMemo(() => {
    if (runningFamilyIds.length === 0) return []
    /* Identity only (session ids): the layout must NOT depend on the live
       question text — a question arriving with a sync would otherwise rebuild
       the whole layout and defeat React.memo on every card. The question is
       read at render time via streamingQuestionByKey below. */
    return runningFamilyIds.map((sid) => ({ sessionId: String(sid) }))
  }, [runningFamilyIds])

  /* Live question text per streaming session, read at render time (not part
     of the layout memo): only the streaming card re-renders when its question
     arrives, never the whole canvas. */
  const streamingQuestionByKey = useMemo(() => {
    const map = new Map()
    for (const item of live) {
      if (item !== null && item !== undefined) {
        map.set(String(item.sessionId), typeof item.question === 'string' ? item.question : '')
      }
    }
    return map
  }, [live])

  const mountBulge = clampMountBulge(settings.mindmapMountBulge)
  /* Configured models for the AI-summary picker (shared hook; the 60 s module
     cache makes this free after the settings panel fetched it). */
  const summaryModels = useMindmapSummaryModels()
  const summaryModelList = summaryModels !== null && summaryModels?.available === true && Array.isArray(summaryModels?.models)
    ? summaryModels.models.filter(m => m !== null && m !== undefined && typeof m?.model === 'string' && m.model !== '')
    : []
  /* Effective AI-summary config sent with every sync (and regeneration): off unless
     enabled; undefined model = "follow the session's model"; otherwise a fixed route.
     The length is an advisory suggestion, clamped into UI bounds. A stored route missing
     from the catalog falls back to session mode — mirroring the picker's visual fallback
     (the stored value stays so a re-appearing model is picked up again). */
  const summaryLengthRaw = Number(settings.mindmapSummaryLength)
  const summaryLength = Number.isFinite(summaryLengthRaw)
    ? Math.min(MINDMAP_SUMMARY_MAX_LENGTH, Math.max(MINDMAP_SUMMARY_MIN_LENGTH, summaryLengthRaw))
    : MINDMAP_SUMMARY_DEFAULT_LENGTH
  const summarySessionLengthRaw = Number(settings.mindmapSummarySessionLength)
  const summarySessionLength = Number.isFinite(summarySessionLengthRaw)
    ? Math.min(MINDMAP_SUMMARY_SESSION_MAX_LENGTH, Math.max(MINDMAP_SUMMARY_SESSION_MIN_LENGTH, summarySessionLengthRaw))
    : MINDMAP_SUMMARY_SESSION_DEFAULT_LENGTH
  const summaryConfig = settings.mindmapSummaryEnabled === true
    ? (settings.mindmapSummaryModel !== undefined && settings.mindmapSummaryModel !== null
      && typeof settings.mindmapSummaryModel.provider === 'string' && settings.mindmapSummaryModel.provider !== ''
      && typeof settings.mindmapSummaryModel.model === 'string' && settings.mindmapSummaryModel.model !== ''
      && summaryModelList.some(m => m.provider === settings.mindmapSummaryModel.provider && m.model === settings.mindmapSummaryModel.model)
      ? { provider: settings.mindmapSummaryModel.provider, model: settings.mindmapSummaryModel.model, length: summaryLength, sessionLength: summarySessionLength }
      : { mode: 'session', length: summaryLength, sessionLength: summarySessionLength })
    : null
  /* Read at sync-issue time (like runningFamilyIdsRef) so a settings change
     applies without recreating the timers. */
  const summaryConfigRef = useRef(summaryConfig)
  summaryConfigRef.current = summaryConfig
  /* Structure-only fingerprint: the layout memo depends on THIS (not the whole
     doc) so an AI-summary write re-renders only the affected card instead of
     rebuilding every node entry (which would defeat React.memo on the cards). */
  const structureFp = useMemo(() => mindmapDocStructureFingerprint(doc), [doc])
  const layout = useMemo(() => mindmapDocLayout(doc, streamingCards, mountBulge, peekedRuns), [structureFp, streamingCards, mountBulge, peekedRuns])
  layoutRef.current = layout
  /* Top-level session drag sort: the top-level ids (their count decides whether a head is
     draggable) and the session set of the active branch (the whole branch dims during a drag). */
  const topLevelSortIds = useMemo(() => mindmapTopLevelOrder(doc), [doc])
  const canSortTopSessions = topLevelSortIds.length > 1
  const dragSourceIds = useMemo(() => sortDragSourceId === null
    ? EMPTY_SESSION_IDS
    : mindmapBranchSessionIds(doc, sortDragSourceId), [doc, sortDragSourceId])

  /* Edge path strings plus per-streaming metadata, derived from the layout and
     stable between doc changes — memoized so a re-render does not rebuild them
     (edge `d` paths are precomputed by the layout). */
  const edgeView = useMemo(() => {
    const byKey = new Map()
    for (const node of layout.nodes) byKey.set(node.key, node)
    /* Per-streaming metadata for the SVG <defs> + ring palette lookups. */
    const streamingEntries = []
    for (const node of layout.nodes) {
      if (node.streaming !== true) continue
      const palette = mindmapStreamPalette(node.sessionId)
      const gradId = mindmapGradientId(node.sessionId)
      const entry = { entry: node, parentKey: node.parentKey, palette, gradId }
      const parent = node.parentKey === undefined ? undefined : byKey.get(node.parentKey)
      if (parent !== undefined) {
        entry.bbox = {
          x1: parent.x + parent.width,
          y1: parent.y + parent.height / 2,
          x2: node.x,
          y2: node.y + node.height / 2,
        }
      }
      streamingEntries.push(entry)
    }
    /* An edge TARGETING a live streaming card (`to` is a `streaming:<sid>` key by
       construction) is a flowing pair edge: it carries its own gradient id + palette
       derived from the sid in the key, so flow styling never depends on a key-matching map. */
    const edges = []
    for (const edge of layout.edges) {
      const from = byKey.get(edge.from)
      const to = byKey.get(edge.to)
      if (from === undefined || to === undefined) continue
      /* Keep the edge's from/to identities so the render pass can mark the
         current card's ancestor-trace edges. */
      let flow
      if (typeof edge.to === 'string' && edge.to.startsWith('streaming:')) {
        const sid = edge.to.slice('streaming:'.length)
        flow = {
          gradId: mindmapGradientId(sid),
          palette: mindmapStreamPalette(sid),
        }
      }
      edges.push({ from: edge.from, to: edge.to, d: edge.d, mount: edge.mount === true, flow })
    }
    return { edges, streamingEntries }
  }, [layout])

  /* Fit once when the map first becomes visible; later layout growth keeps the
     user's view (restore-view refits at any time). */
  useLayoutEffect(() => { viewport.refitIfUnfitted() }, [layout.height, layout.width, viewport])


  /* Key of the current session's chain tail for the current highlight (badge +
     solid selection highlight + ancestor trace all derive from it). The head
     card never carries the badge — it lands on the tail: the last question
     card, the empty placeholder, or the streaming card while generating. */
  const currentKey = useMemo(() => {
    if (doc === null || rootId === null) return undefined
    const current = String(sessionId)
    const entry = (doc.sessions ?? []).find(s => String(s?.sessionId) === current)
    if (entry === undefined) return undefined
    if (runningFamilyIds.includes(current)) return `streaming:${current}`
    const turns = entry.turns ?? []
    const last = turns[turns.length - 1]
    if (last === undefined) return mindmapEmptyKey(current)
    /* A folded chain tail: the badge lands on the folded card (the run's
       first card) unless the run is temporarily expanded — then the tail
       card itself is visible and carries the badge. */
    if (last.folded === true) {
      const run = mindmapFoldedRunOf(doc, current, last.seq)
      const peeked = run !== null && peekedRuns.has(`${current}:${run.firstSeq}`)
      if (run !== null && !peeked) {
        const startTurn = turns.find(t => t !== null && t !== undefined && Number(t?.seq) === run.firstSeq)
        if (startTurn !== undefined) return mindmapDocKey(current, startTurn.seq)
      }
    }
    return mindmapDocKey(current, last.seq)
  }, [doc, rootId, runningFamilyIds, sessionId, peekedRuns])

  /* Ancestor trace of the current card: walk the layout's edges BACKWARD from currentKey
     (`to → from`) to the root (no incoming edge). Yields the parent node keys (the card itself
     keeps the solid highlight, hence excluded) and the path's edge identities; the render marks
     those edges dashed primary-blue and those parent nodes with dashed borders. Memoized on
     [currentKey, layout] so an in-family switch re-traces cheaply without touching the pan/zoom. */
  const trace = useMemo(() => {
    const ancestorSet = new Set()
    const activeEdgeKeys = new Set()
    if (currentKey === undefined) return { ancestorSet, activeEdgeKeys }
    const parentOf = new Map()
    for (const edge of layout.edges) parentOf.set(edge.to, edge.from)
    let key = currentKey
    while (key !== undefined && parentOf.has(key)) {
      const parentKey = parentOf.get(key)
      if (parentKey === undefined) break
      ancestorSet.add(parentKey)
      activeEdgeKeys.add(`${parentKey}\u0000${key}`)
      key = parentKey
    }
    return { ancestorSet, activeEdgeKeys }
  }, [currentKey, layout])

  /* Hover ancestor trace: the SAME backward walk as `trace`, but rooted at the card under the
     pointer. The two traces render as a union, so hovering adds its chain over the selection's.
     A stale hoverKey (card replaced by a sync while hovered) matches no node and yields an
     empty trace. */
  const hoverTrace = useMemo(() => {
    const ancestorSet = new Set()
    const activeEdgeKeys = new Set()
    if (hoverKey === undefined) return { ancestorSet, activeEdgeKeys }
    const parentOf = new Map()
    for (const edge of layout.edges) parentOf.set(edge.to, edge.from)
    let key = hoverKey
    while (key !== undefined && parentOf.has(key)) {
      const parentKey = parentOf.get(key)
      if (parentKey === undefined) break
      ancestorSet.add(parentKey)
      activeEdgeKeys.add(`${parentKey}\u0000${key}`)
      key = parentKey
    }
    return { ancestorSet, activeEdgeKeys }
  }, [hoverKey, layout])

  /* A hovered card can be removed by a sync (a turn folds, a card is deleted in another
     tab): its DOM node is replaced without a mouseleave, so the key would linger and light
     up a FUTURE same-key card (seq reuse after a deletion) while no pointer is on it.
     Clear it whenever the layout no longer contains the hovered node. */
  useEffect(() => {
    if (hoverKey === undefined) return
    let found = false
    for (const node of layout.nodes) {
      if (node.key === hoverKey) { found = true; break }
    }
    if (!found) setHoverKey(undefined)
  }, [hoverKey, layout])

  /* A peeked run can dissolve under a sync (another tab permanently unfolded
     it, a card was deleted, the run shrank): clear the peek when the run no
     longer starts at the remembered first seq. */
  useEffect(() => {
    if (peekedRuns.size === 0) return
    let next = null
    for (const key of peekedRuns) {
      const sep = key.indexOf(':')
      const sid = key.slice(0, sep)
      const firstSeq = Number(key.slice(sep + 1))
      const run = mindmapFoldedRunOf(doc, sid, firstSeq)
      if (run === null || run.firstSeq !== firstSeq) {
        if (next === null) next = new Set(peekedRuns)
        next.delete(key)
      }
    }
    if (next !== null) setPeekedRuns(next)
  }, [peekedRuns, doc])

  /* Open a session inside the map: openSession switches the right-side chat to
     it and moves the current highlight here; the map itself stays open. */
  const openBranch = useCallback((id) => {
    switchToSession(String(id))
  }, [switchToSession])

  /* Fork a new branch session at a card's turn/end seq, record it in the doc and persist. The
     child opens ONLY after the doc write completes, so the branch is already in the document
     when shown (its map view can never miss the doc and split off a new one). forkAt no longer
     opens the child; this function opens it into the chat so the conversation continues from there. */
  const forkBranchAt = useCallback((ownerId, turn) => {
    /* The ref is the authoritative same-tick gate (see forkingRef above); the
       state guard additionally stops a second fork after re-render. */
    if (forkingRef.current || forking || turn === undefined) return
    forkingRef.current = true
    setForkError(null)
    setForking(true)
    const root = rootIdRef.current ?? rootId
    const currentDoc = doc
    localWriteSeqRef.current += 1
    savingRef.current += 1
    Promise.resolve(forkAtRef.current(String(ownerId), turn.seq))
      .then(async (childId) => {
        /* A nested fork: the new session hangs off the clicked card. */
        const session = {
          id: `s${Date.now()}${mindmapClientSessionSeq++}`,
          sessionId: String(childId),
          parentSessionId: String(ownerId),
          forkTurn: Number(turn.t),
          parentTurn: Number(turn.n),
          forkSeq: Number(turn.seq),
          turns: [],
        }
        /* Build from the LATEST doc (docRef), not the render-time closure, so a sync or
           summary write that landed while forkAt was in flight is kept (the closure doc would
           otherwise clobber it in the optimistic update and in the persisted write). */
        const base = docRef.current ?? currentDoc
        const next = { ...base, sessions: [...(base?.sessions ?? []), session], updatedAt: Date.now() }
        setDoc(next)
        lastFingerprintRef.current = mindmapDocFingerprint(next)
        try {
          await saveDocRef.current(root, next)
        } catch (error) {
          /* The branch must not outlive its document entry: archive the fresh
             (still empty) session so a failed write can't leave an orphan. */
          try { await archiveSessionRef.current(String(childId)) } catch { /* best effort */ }
          /* Roll the optimistic branch back (unless a concurrent sync has since
             moved the doc on) so a failed fork never leaves a card whose session
             was just archived — the periodic sync would otherwise keep showing
             a dead branch for up to 2.5 s. */
          setDoc(prev => (prev === next ? base : prev))
          lastFingerprintRef.current = mindmapDocFingerprint(base)
          mindmapRegistry.forgetMember(String(childId))
          throw error
        }
        if (!mountedRef.current) return
        /* The child belongs to THIS family from this instant, before the chat switches to it:
           the preview column's key must not fall back to the raw child id while the index
           refresh is still in flight (that remount would hide the docked map tab). */
        mindmapRegistry.noteMember(String(root), String(childId))
        /* Open into chat so the next message extends from exactly the clicked
           card. */
        switchToSession(String(childId))
      })
      .then(() => {
        if (!mountedRef.current) return
        showNotice(translate('mindmap.forked'))
        mindmapRegistry.markDirty()
      })
      .catch((error) => {
        if (mountedRef.current) setForkError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        forkingRef.current = false
        savingRef.current -= 1
        if (mountedRef.current) setForking(false)
        /* A fold pill clicked while this write held the gate lands now. */
        if (mountedRef.current && foldQueueRef.current.length > 0) drainFoldRef.current?.()
      })
  }, [doc, forking, rootId, showNotice, switchToSession])

  /* Click the VIRTUAL root node: create a brand-new EMPTY top-level session (no inherited
     turns) hanging directly off the root node, record it in the doc and persist, then open it
     so the user can ask the first question. It is created in the workspace the map was CREATED
     in (doc.workspaceCwd, recorded at conversion) so it lands in the same sidebar group
     wherever the anchor session now lives. */
  const addRootSession = useCallback(() => {
    /* The ref is the authoritative same-tick gate (see forkingRef above); the
       state guard additionally stops a second create after re-render. */
    if (forkingRef.current || forking) return
    forkingRef.current = true
    setForkError(null)
    setForking(true)
    const root = rootIdRef.current ?? rootId
    const currentDoc = doc
    localWriteSeqRef.current += 1
    savingRef.current += 1
    const recordedCwd = (typeof currentDoc?.workspaceCwd === 'string' && currentDoc.workspaceCwd !== '')
      ? currentDoc.workspaceCwd
      : undefined
    Promise.resolve(createSessionRef.current(recordedCwd, String(root)))
      .then(async (childId) => {
        const session = {
          id: `s${Date.now()}${mindmapClientSessionSeq++}`,
          sessionId: String(childId),
          parentSessionId: null,
          parentTurn: null,
          forkTurn: 0,
          forkSeq: null,
          turns: [],
        }
        /* Build from the LATEST doc (docRef), not the render-time closure, so a
           sync or summary write that landed while the session was being created
           is kept (the closure doc would otherwise clobber it). */
        const base = docRef.current ?? currentDoc
        const next = { ...base, sessions: [...(base?.sessions ?? []), session], updatedAt: Date.now() }
        setDoc(next)
        lastFingerprintRef.current = mindmapDocFingerprint(next)
        try {
          await saveDocRef.current(root, next)
        } catch (error) {
          /* The fresh session must not outlive its document entry: archive it
             so a failed write can't leave an orphan. */
          try { await archiveSessionRef.current(String(childId)) } catch { /* best effort */ }
          setDoc(prev => (prev === next ? base : prev))
          lastFingerprintRef.current = mindmapDocFingerprint(base)
          mindmapRegistry.forgetMember(String(childId))
          throw error
        }
        if (!mountedRef.current) return
        /* Family membership before the chat switch — see forkBranchAt above. */
        mindmapRegistry.noteMember(String(root), String(childId))
        /* Open the new session into chat so the next message starts it. */
        switchToSession(String(childId))
      })
      .then(() => {
        if (!mountedRef.current) return
        showNotice(translate('mindmap.sessionCreated'))
        mindmapRegistry.markDirty()
      })
      .catch((error) => {
        if (mountedRef.current) setForkError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        forkingRef.current = false
        savingRef.current -= 1
        if (mountedRef.current) setForking(false)
        if (mountedRef.current && foldQueueRef.current.length > 0) drainFoldRef.current?.()
      })
  }, [doc, forking, rootId, showNotice, switchToSession])

  /* Stable ref bridges for the card click/menu callbacks: openCard/openCardMenu
     are passed to EVERY memoized card, so their identities must NOT change when
     the doc does (a summary-only write would otherwise defeat React.memo and
     rebuild the whole canvas — the structureFp optimization). The refs always
     hold the latest callbacks/state; the callbacks themselves are stable. */
  const openBranchRef = useRef(openBranch)
  openBranchRef.current = openBranch
  const forkBranchAtRef = useRef(forkBranchAt)
  forkBranchAtRef.current = forkBranchAt
  const addRootSessionRef = useRef(addRootSession)
  addRootSessionRef.current = addRootSession
  const listRef = useRef(list)
  listRef.current = list
  /* Click a node: the root creates a NEW top-level session; a head switches to its session;
     a card switches (parked tail / streaming / empty placeholder) or forks a nested session
     (intermediate card, or the last completed card of a session CURRENTLY generating — its
     real tail is the streaming card). The new session joins the SAME document — never a new
     mind map — and stays hidden from the sidebar list. */
  const openCard = useCallback((node) => {
    if (node === undefined) return
    /* A drag just ended (or another pointer is still dragging): swallow the click the browser
       synthesizes after the drag. A press that never crossed the drag threshold leaves both
       guards untouched, so a plain click still switches/fork/peeks as before. */
    if (sortDragRef.current?.phase === 'dragging') return
    if (Date.now() - lastSortDragEndRef.current < MINDMAP_SORT_CLICK_GUARD_MS) return
    /* Single source of truth for the click outcome: the same decision tree the hover hint
       uses (mindmapCardClickAction), so the hint can never drift. 'new' creates a top-level
       session at the root; 'switch' opens the node's own session; 'fork' branches a new
       session at this card's turn. The two WRITE branches guard themselves on the doc-write
       gate (forkBranchAt / addRootSession); this callback deliberately does NOT gate 'switch'
       and 'peek' on it — they only move the chat/highlight, so a card click during an unrelated
       write must keep working. Gating the whole callback on forkingRef made those clicks
       silently do nothing. */
    const action = mindmapCardClickAction(node, docRef.current, runningFamilyIdsRef.current, lastTurnSeqBySessionRef.current)
    if (action === 'new') addRootSessionRef.current()
    else if (action === 'switch') openBranchRef.current(node.sessionId)
    else if (action === 'fork') forkBranchAtRef.current(node.sessionId, node.turn)
    /* A folded card: temporarily expand its run (peek) — the folded attribute
       is untouched. Clicking replaces the peek set with just this run. */
    else if (action === 'peek') setPeekedRuns(new Set([`${String(node.sessionId)}:${Number(node.turn?.seq)}`]))
  }, [])

  /* Stable hover callback for the memoized nodes: while a top-level sort drag is active the
     ancestor trace must not chase cards under the pointer. */
  const setHoverKeySafe = useCallback((key) => {
    if (sortDragRef.current?.phase === 'dragging') return
    setHoverKey(key)
  }, [])

  /* Right-click a node: remember WHICH node so the menu can rename a session
     (head / card), delete a card, or open the root menu (workspace choice +
     archive the whole map). */
  const openCardMenu = useCallback((entry, x, y) => {
    if (sortDragRef.current?.phase === 'dragging') return
    if (entry.kind === 'root') {
      /* Root menu: choose the workspace new sessions land in (from the doc's
         workspaceCwd) + archive the whole map. The workspace list is fetched
         synchronously from the host action face. */
      const raw = listWorkspacesRef.current?.()
      const items = Array.isArray(raw) ? raw : []
      const current = (typeof docRef.current?.workspaceCwd === 'string' && docRef.current.workspaceCwd !== '') ? docRef.current.workspaceCwd : ''
      setMenu({ kind: 'root', workspaces: items, current, x, y })
      return
    }
    if (entry.kind === 'head') {
      setMenu({
        kind: 'head',
        sessionId: String(entry.sessionId),
        sessionTitle: (listRef.current.titles[String(entry.sessionId)] ?? ''),
        x, y,
      })
      return
    }
    /* A card is "marked folded" when it IS the folded card (entry.folded) or
       when it is a folded-marked turn temporarily expanded (peeked — the
       layout node's turn still carries folded: true from the doc). */
    const markedFolded = entry.folded === true || entry.turn?.folded === true
    setMenu({
      kind: 'card',
      sessionId: String(entry.sessionId),
      sessionTitle: (listRef.current.titles[String(entry.sessionId)] ?? ''),
      question: entry.empty ? undefined : String(entry.turn?.user ?? ''),
      turnSeq: entry.empty ? undefined : Number(entry.turn?.seq),
      turnN: entry.empty ? undefined : Number(entry.turn?.n),
      empty: entry.empty === true,
      folded: markedFolded,
      /* Only the folded card itself carries the run's count (a peeked card is
         one turn of the run): the menu uses it to tell "uncheck = unfold the
         whole run" (folded card) from "uncheck = unfold this card" (peeked). */
      foldCount: entry.folded === true ? Number(entry.foldCount ?? 1) : undefined,
      x, y,
    })
  }, [])
  /* Right-click a BLANK area (viewport/canvas background, edges): open the
     blank-area menu (create session / fold all / unfold all). Cards stop
     propagation in their own onContextMenu, so only blank hits reach here. */
  const openBlankMenu = useCallback((event) => {
    event.preventDefault()
    if (sortDragRef.current?.phase === 'dragging') return
    setMenu({ kind: 'blank', x: event.clientX, y: event.clientY })
  }, [])
  const closeMenu = useCallback(() => { setMenu(null) }, [])
  useEffect(() => {
    if (menu === null) return undefined
    const onPointerDown = event => {
      if (menuRef.current !== null && event.target instanceof Node && menuRef.current.contains(event.target)) return
      closeMenu()
    }
    const onKeyDown = event => { if (event.key === 'Escape') closeMenu() }
    /* Same inside-menu guard as pointerdown: the root "choose workspace" menu is itself
       scrollable (max-height + overflow-y), so scrolling its list must not close it. Every
       other scroll closes the menu only when it can move the canvas it is anchored to — the
       chat's streaming tail follow must not (see menu-dismiss.js). */
    const onScroll = event => {
      if (menuRef.current !== null && event.target instanceof Node && menuRef.current.contains(event.target)) return
      if (dismissesMenuOnScroll(event, viewportRef.current)) closeMenu()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [menu, closeMenu])

  const startRename = useCallback(() => {
    if (menu === null) return
    setMenu(null)
    setRenameError(null)
    setRenameTarget({ sessionId: menu.sessionId, title: list.titles[menu.sessionId] ?? '' })
  }, [menu, list])
  const closeRename = useCallback(() => {
    if (renameBusy) return
    setRenameTarget(null)
    setRenameError(null)
  }, [renameBusy])
  const confirmRename = useCallback(() => {
    if (renameBusy || renameTarget === null) return
    const trimmed = renameTarget.title.trim()
    if (trimmed === '') return
    setRenameBusy(true)
    setRenameError(null)
    Promise.resolve(renameSessionRef.current(renameTarget.sessionId, trimmed))
      .then(() => {
        /* Renaming the ROOT session should also update the map's OWN title (doc.rootTitle):
           the map header and the sidebar entry display rootTitle, which is independent of the
           session title — without this the user's rename of the root head appears to do
           nothing. The targeted /rename endpoint avoids the GET-then-POST round trip (the
           sidebar panel uses the same one). Best-effort: a doc-title failure after a successful
           session rename only warns — the next sync's fingerprint carries rootTitle either way. */
        if (rootIdRef.current !== null && String(renameTarget.sessionId) === String(rootIdRef.current)
          && typeof renameDocRef.current === 'function') {
          return Promise.resolve(renameDocRef.current(String(rootIdRef.current), trimmed)).then((result) => {
            /* Optimistically update the LOCAL doc: a structural write landing before the next
               sync would otherwise carry the OLD rootTitle and write it back over the Host's
               freshly renamed one (the local fingerprint would then pin the stale title until
               the next rename). Prefer the Host's returned doc; fall back to a local patch when
               the response shape is unexpected. */
            if (!mountedRef.current) return undefined
            const current = docRef.current ?? null
            const updated = result?.doc !== null && result?.doc !== undefined
              ? result.doc
              : current !== null && String(current.rootSessionId) === String(rootIdRef.current)
                ? { ...current, rootTitle: trimmed, updatedAt: Date.now() }
                : null
            if (updated !== null) {
              localWriteSeqRef.current += 1
              setDoc(updated)
              lastFingerprintRef.current = mindmapDocFingerprint(updated)
              onTitleChangeRef.current?.(trimmed)
            }
            return undefined
          }).catch((error) => {
            if (mountedRef.current) console.warn('workspace-studio: mindmap rootTitle rename failed:', error)
            return undefined
          })
        }
        return undefined
      })
      .then(() => {
        if (!mountedRef.current) return
        setRenameBusy(false)
        setRenameTarget(null)
        showNotice(translate('mindmap.renamed'))
      })
      .catch((error) => {
        if (!mountedRef.current) return
        setRenameBusy(false)
        setRenameError(error instanceof Error ? error.message : String(error))
      })
  }, [renameBusy, renameTarget, showNotice])

  /* Pick the workspace new top-level sessions (created via the root node's
     click) will land in. Persisted to the doc's workspaceCwd; '' clears the
     choice (ungrouped). */
  const selectWorkspace = useCallback((cwd, title) => {
    /* Shared write gate: refuse while any doc write (fork/delete/archive) is in
       flight so two writers can never interleave their read-modify-write. */
    if (forkingRef.current || menu === null || menu.kind !== 'root' || doc === null || rootId === null) return
    forkingRef.current = true
    setMenu(null)
    /* Build from the LATEST doc (docRef), not the render-time closure, so a
       sync/regenerate that landed since this callback was created is kept. */
    const base = docRef.current ?? doc
    const next = { ...base, workspaceCwd: cwd, updatedAt: Date.now() }
    localWriteSeqRef.current += 1
    savingRef.current += 1
    setDoc(next)
    lastFingerprintRef.current = mindmapDocFingerprint(next)
    /* The root may have been re-anchored by a sync since this callback was
       created (same rule as every other doc write in this component). */
    Promise.resolve(saveDocRef.current(String(rootIdRef.current ?? rootId), next))
      .then(() => {
        if (!mountedRef.current) return
        mindmapRegistry.markDirty()
        showNotice(cwd === ''
          ? translate('mindmap.workspace.cleared')
          : translate('mindmap.workspace.set', { name: title ?? cwd }))
      })
      .catch((error) => {
        if (!mountedRef.current) return
        setDoc(prev => (prev === next ? base : prev))
        lastFingerprintRef.current = mindmapDocFingerprint(base)
        showNoticeError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        savingRef.current -= 1
        forkingRef.current = false
        if (mountedRef.current && foldQueueRef.current.length > 0) drainFoldRef.current?.()
      })
  }, [doc, menu, rootId, showNotice, showNoticeError])

  /* Apply every fold intent waiting in the queue to the optimistic doc.
     Idempotent by construction (mindmapApplyFoldIntent returns the same doc when
     the change is already reflected), so the writer's loop can call it again
     after a click that landed mid-flight. Returns the consumed intents. */
  const applyQueuedFolds = useCallback(() => {
    const pending = foldQueueRef.current
    if (pending.length === 0) return pending
    foldQueueRef.current = []
    const base = docRef.current
    if (base === null) return pending
    /* This batch's rollback target: the last doc the Host accepted, or — before
       the batch's first optimistic change — the doc it starts from. */
    if (foldAckRef.current === null) foldAckRef.current = base
    let next = base
    for (const intent of pending) {
      next = mindmapApplyFoldIntent(next, intent)
      foldIntentRef.current = intent
    }
    if (next !== base) {
      docRef.current = next
      localWriteSeqRef.current += 1
      setDoc(next)
      lastFingerprintRef.current = mindmapDocFingerprint(next)
    }
    return pending
  }, [])

  /* Is there fold work the drain must still land? A waiting intent, or an optimistic doc the
     Host has not accepted yet — measured against the CURRENT root, so a doc left behind by
     another family can never make the drain spin. A null `foldAckRef` means "no accepted doc
     known yet", never "dirty": only applyQueuedFolds ever creates optimistic changes and it
     always seeds the ack first, so an unseeded ack with an empty queue has nothing to write. */
  const foldWorkPending = useCallback(() => {
    if (foldQueueRef.current.length > 0) return true
    const current = docRef.current
    const liveRoot = rootIdRef.current ?? null
    if (current === null || liveRoot === null) return false
    if (String(current.rootSessionId ?? '') !== String(liveRoot)) return false
    return foldAckRef.current !== null && foldAckRef.current !== current
  }, [])

  /* Drain the fold queue: apply what waited behind a structural write, then keep
     writing the optimistic doc until no click arrived during the POST — N rapid
     clicks therefore cost at most one extra write and NONE of them is dropped.
     Holds the same doc-write gate as the structural writers (`forkingRef`), so a
     fold write can never interleave its read-modify-write with a fork/delete
     and a structural writer's finally() kicks this drain when it lets go. */
  const drainFoldQueue = useCallback(() => {
    if (foldWritingRef.current) return
    /* A structural write owns the doc right now: it kicks this drain when done. */
    if (forkingRef.current) return
    /* Something to write = a waiting intent OR a doc the Host has not accepted
       yet. The queued clicks are applied the MOMENT they arrive (that is the
       point), so an empty queue with a dirty doc is the normal shape of a first
       click — checking the queue alone would drop every write. */
    if (foldQueueRef.current.length === 0
      && (foldAckRef.current === null || docRef.current === foldAckRef.current)) return
    const root = rootIdRef.current ?? rootId
    if (root === null || docRef.current === null) { foldQueueRef.current = []; return }
    foldWritingRef.current = true
    forkingRef.current = true
    savingRef.current += 1
    const write = async () => {
      let wrote = false
      /* Bounded rounds: an extra round means the doc moved during the POST (a
         click, or a summary write landing). A pathological churn must never hold
         the write gate open in a loop — the finally's re-kick (and the safety
         effect) resumes the leftover work. */
      let rounds = 0
      try {
        while (rounds < 8) {
          rounds += 1
          applyQueuedFolds()
          const snapshot = docRef.current
          if (snapshot === null) break
          /* The family can change under a long write (a session switch reloads the map, a sync
             re-anchors the doc): only a doc that still belongs to the root this drain started
             with may be written, or the Host rejects the POST (doc.rootSessionId mismatch) and
             the user gets an error toast for a write they never asked for. */
          if (String(snapshot.rootSessionId ?? '') !== String(root)
            || String(rootIdRef.current ?? '') !== String(root)) break
          if (snapshot === foldAckRef.current) break
          await saveDocRef.current(String(root), snapshot)
          /* This drain may have outlived its family: a switched-in map owns
             foldAckRef now, so leave it to that family's own writes. */
          if (String(rootIdRef.current ?? '') === String(root)) foldAckRef.current = snapshot
          wrote = true
          /* A click that arrived while this POST was in flight has already
             applied itself optimistically and re-filled the queue: write the
             newer doc too, never drop the click. */
          if (foldQueueRef.current.length === 0 && docRef.current === snapshot) break
        }
        if (!mountedRef.current || !wrote) return
        mindmapRegistry.markDirty()
        /* The notice names what the batch DID: a run intent and an explicit
           folded:false are both unfolds (a run intent carries no flag). */
        const settled = foldIntentRef.current
        showNotice(translate(settled?.kind === 'run' || settled?.folded === false ? 'mindmap.unfold.done' : 'mindmap.fold.done'))
      } catch (error) {
        if (!mountedRef.current) return
        /* Roll the optimistic doc back to the last doc the Host ACCEPTED: a
           failed write must not leave a folded card the document does not have
           (the next sync would un-fold it under the user's cursor). */
        const ack = foldAckRef.current
        if (ack !== null) {
          docRef.current = ack
          setDoc(ack)
          lastFingerprintRef.current = mindmapDocFingerprint(ack)
        }
        showNoticeError(error instanceof Error ? error.message : String(error))
      } finally {
        foldIntentRef.current = null
        foldWritingRef.current = false
        forkingRef.current = false
        savingRef.current -= 1
        /* A click may have landed while the failure path ran, and a click that
           arrived for the family this drain just left is still unwritten even
           with an empty queue: give the drain another look. `foldWorkPending`
           keeps that honest — a doc that does not belong to the current root
           would otherwise re-kick forever. */
        if (mountedRef.current && foldWorkPending()) drainFoldRef.current?.()
      }
    }
    void write()
  }, [applyQueuedFolds, foldWorkPending, rootId, showNotice, showNoticeError])
  drainFoldRef.current = drainFoldQueue

  /* Queue ONE fold/unfold intent. With the doc free the change is applied optimistically
     RIGHT NOW (instant canvas feedback) and written by the drain; while a STRUCTURAL write owns
     the doc the intent waits and the drain applies it once that write settles — applying it
     earlier would persist a change through a doc that write may still roll back. Never returns
     without landing the click. Same target twice = the last intent wins. */
  const queueFoldIntent = useCallback((intent) => {
    if (docRef.current === null || (rootIdRef.current ?? rootId) === null) return
    const key = `${intent.kind}:${intent.sessionId}:${intent.seq}`
    const queue = foldQueueRef.current
    const existing = queue.findIndex(item => item.key === key)
    if (existing !== -1) queue.splice(existing, 1)
    queue.push({ ...intent, key })
    /* The doc is ours to update unless a STRUCTURAL write owns it (this drain
       holds the same gate, hence the foldWritingRef exemption). */
    if (forkingRef.current && !foldWritingRef.current) return
    applyQueuedFolds()
    drainFoldRef.current?.()
  }, [applyQueuedFolds, rootId])

  /* Safety net for the queue: the structural writer that held the gate usually kicks the drain
     from its finally; this effect lands a fold that any other path left queued (state-only gate
     flip, a writer that settled during a re-render). Two ref reads per render, and a no-op
     whenever the queue is empty — which is the normal case. */
  useEffect(() => {
    if (foldWritingRef.current || forkingRef.current) return
    if (foldQueueRef.current.length === 0) return
    drainFoldRef.current?.()
  }, [doc, forking])

  /* Toggle the persisted folded attribute of ONE card (the hover 折叠 pill and the right-click
     menu checkbox): checking folds the card (merging with consecutive folded neighbors),
     unchecking permanently unfolds it (the run splits). Both go through the queue above, so a
     click that arrives while a previous fold is still being written is honored instead of refused. */
  const toggleFold = useCallback((sessionId, seq, folded) => {
    queueFoldIntent({ kind: 'turn', sessionId: String(sessionId), seq: Number(seq), folded: folded === true })
  }, [queueFoldIntent])

  /* Permanently unfold a WHOLE folded run (the folded card's checkbox uncheck):
     clear the folded attribute on every turn of the run. */
  const unfoldRun = useCallback((sessionId, firstSeq) => {
    queueFoldIntent({ kind: 'run', sessionId: String(sessionId), seq: Number(firstSeq) })
  }, [queueFoldIntent])

  /* Fold-now: end the temporary expand (peek) of the folded run that owns
     `seq` — pure view state, the folded attribute is untouched (no doc write).
     Parameterised so the right-click menu item and the card's hover pill share
     ONE implementation (the pill passes the card's own session/seq). */
  const foldRunNow = useCallback((sessionId, seq) => {
    const run = mindmapFoldedRunOf(docRef.current, String(sessionId), Number(seq))
    if (run === null) { setPeekedRuns(new Set()); return }
    const key = `${String(sessionId)}:${run.firstSeq}`
    setPeekedRuns(prev => {
      if (!prev.has(key)) return prev
      const next = new Set(prev)
      next.delete(key)
      return next
    })
  }, [])
  const foldNow = useCallback(() => {
    if (menu === null || menu.kind !== 'card' || !Number.isSafeInteger(menu.turnSeq)) return
    const sessionId = String(menu.sessionId)
    const turnSeq = Number(menu.turnSeq)
    setMenu(null)
    foldRunNow(sessionId, turnSeq)
  }, [menu, foldRunNow])

  /* Fold-pill wiring for the memoized branch cards (hover 折叠 on a normal card, 取消折叠 +
     立刻折叠 on a peeking card). The pills need STABLE callback identities — a changing prop
     would defeat the card memo and rebuild every card on each render — so the real actions are
     reached through refs, exactly like openCard/openCardMenu above. The ref lives HERE, after
     the doc-writing action it wraps: a useRef(toggleFold) further up would be a TDZ error. */
  const toggleFoldRef = useRef(toggleFold)
  toggleFoldRef.current = toggleFold
  const foldRunNowRef = useRef(foldRunNow)
  foldRunNowRef.current = foldRunNow
  const foldCardPill = useCallback((sessionId, seq) => {
    toggleFoldRef.current(String(sessionId), Number(seq), true)
  }, [])
  /* Permanently unfold ONE peeking card — the exact path of unchecking the menu's fold box on a
     peeked card: the run's other turns keep their folded marks (they collapse again), and the
     stale peek key is pruned by the peek-cleanup effect once the run no longer starts at the
     remembered seq. */
  const unfoldOneCardPill = useCallback((sessionId, seq) => {
    toggleFoldRef.current(String(sessionId), Number(seq), false)
  }, [])
  const foldNowCardPill = useCallback((sessionId, seq) => {
    foldRunNowRef.current(String(sessionId), Number(seq))
  }, [])

  /* Blank-area menu items — pure view state, the folded markers are never
     touched (no doc write, no sync): fold-all folds back every temporarily
     expanded (peeked) run; unfold-all peeks every folded run. The menu closes
     first (same as every other menu item). */
  const foldAllCollapsible = useCallback(() => {
    setMenu(null)
    setPeekedRuns(new Set())
  }, [])
  const unfoldAllFolded = useCallback(() => {
    setMenu(null)
    /* Peek every folded run: collect each run's first turn (a run starts at a
       folded turn whose predecessor is not folded). */
    const runs = new Set()
    for (const s of docRef.current?.sessions ?? []) {
      if (s === null || s === undefined) continue
      const turns = s.turns ?? []
      for (let i = 0; i < turns.length; i += 1) {
        const t = turns[i]
        if (t === null || t === undefined || t.folded !== true) continue
        if (i > 0 && turns[i - 1]?.folded === true) continue
        runs.add(`${String(s.sessionId)}:${Number(t.seq)}`)
      }
    }
    setPeekedRuns(runs)
  }, [])
  /* Create-session: the same action as the toolbar button / root node click —
     create a new top-level empty session and open it. */
  const createSessionFromBlankMenu = useCallback(() => {
    setMenu(null)
    addRootSessionRef.current()
  }, [])

  /* The menu checkbox click: unchecking a FOLDED card permanently unfolds the
     whole run; unchecking a peeked (marked) card unfolds just that card;
     checking an unmarked card folds it. The menu closes first (same as every
     other menu item) — the fold/unfold lands immediately on the canvas. */
  const toggleFoldFromMenu = useCallback(() => {
    if (menu === null || menu.kind !== 'card' || !Number.isSafeInteger(menu.turnSeq)) return
    const sessionId = String(menu.sessionId)
    const turnSeq = Number(menu.turnSeq)
    const isFoldedCard = menu.folded === true && menu.foldCount !== undefined
    setMenu(null)
    if (isFoldedCard) {
      unfoldRun(sessionId, turnSeq)
    } else {
      toggleFold(sessionId, turnSeq, menu.folded !== true)
    }
  }, [menu, toggleFold, unfoldRun])

  /* Archive ONE session branch: archive the session + its whole subtree and remove it from
     the doc. Re-anchors when the archived session was the anchor; blocked when it would empty
     the map (use archive-all instead). Shared by the session head's hover "archive" button and
     the right-click menu item: the confirm dialog (and the whole confirm flow) is the same
     state, so the second confirmation can never drift between the two entries. STABLE identity
     — refs only — so the memoized head cards keep their memo (a changing prop would rebuild
     every card on each render). */
  const requestArchiveBranch = useCallback((sessionId) => {
    if (forkingRef.current || archiveBranchBusyRef.current) return
    const target = String(sessionId)
    const plan = mindmapDeletePlan(docRef.current, target, undefined, true)
    setArchiveBranchError(null)
    if (plan === null) {
      /* The session is not in the doc (a concurrent sync removed it): say so
         instead of the misleading "last session" message. */
      showNoticeError(translate('mindmap.delete.missing'))
      return
    }
    if (plan.lastSession === true) {
      showNoticeError(translate('mindmap.delete.lastSession'))
      return
    }
    setArchiveBranchTarget({
      sessionId: target,
      label: (listRef.current.titles[target] ?? '') || translate('mindmap.session.untitled'),
      willArchiveCurrent: (plan.archiveIds ?? []).includes(String(sessionIdRef.current)),
    })
  }, [showNoticeError])
  /* Right-click menu entry: close the menu first, then the shared open. */
  const startArchiveBranch = useCallback(() => {
    if (menu === null || menu.kind !== 'head') return
    const target = String(menu.sessionId)
    setMenu(null)
    requestArchiveBranch(target)
  }, [menu, requestArchiveBranch])
  const closeArchiveBranch = useCallback(() => {
    if (archiveBranchBusy) return
    setArchiveBranchTarget(null)
    setArchiveBranchError(null)
  }, [archiveBranchBusy])
  const confirmArchiveBranch = useCallback(() => {
    if (forkingRef.current || archiveBranchBusy || archiveBranchTarget === null) return
    const root = rootIdRef.current ?? rootId
    const base = docRef.current ?? doc
    if (root === null || base === null) return
    /* Recompute the plan from the LATEST doc (docRef), not the render-time closure: a
       sync that folded new turns while the dialog was open must not be rolled back by a
       write built from the stale session list (the Host's stale-write guard only protects
       whole sessions, not per-session turn regressions). */
    const plan = mindmapDeletePlan(base, archiveBranchTarget.sessionId, undefined, true)
    if (plan === null) {
      setArchiveBranchError(translate('mindmap.delete.missing'))
      return
    }
    if (plan.lastSession === true) {
      setArchiveBranchError(translate('mindmap.delete.lastSession'))
      return
    }
    /* The archive call removes the CURRENT session for this flow in the common case (the head's
       own "archive" action targets the session being viewed). The harness clears
       `dsh.sessions.current` the moment its session is archived, and every transient current
       change remounts the whole preview column — the docked map tab vanishes for the round trip.
       Move the chat to the surviving anchor BEFORE archiving, so no intermediate dead-current
       render can happen (the confirm dialog already announces this switch). */
    const archivesCurrent = (plan.archiveIds ?? []).includes(String(sessionIdRef.current))
    forkingRef.current = true
    setArchiveBranchBusy(true)
    setArchiveBranchError(null)
    localWriteSeqRef.current += 1
    savingRef.current += 1
    const next = { ...base, sessions: plan.sessions, next: plan.next, updatedAt: Date.now() }
    /* Re-anchor when the archived session was the anchor (the doc file moves
       via prevSessionId). */
    let saveRoot = String(root)
    let prevRoot = undefined
    if (!next.sessions.some(s => String(s?.sessionId) === String(saveRoot))) {
      /* Re-anchor to the first SURVIVING top-level session in display order: the top-level
         drag sort can move the anchor away from sessions[0], and a nested entry in that slot
         must never become the root. */
      const anchor = mindmapTopLevelOrder(next)[0]
      if (anchor !== undefined && anchor !== null && anchor !== '') {
        next.rootSessionId = String(anchor)
        saveRoot = String(anchor)
        prevRoot = String(root)
      }
    }
    setDoc(next)
    lastFingerprintRef.current = mindmapDocFingerprint(next)
    /* Leave the session that is about to be archived BEFORE the archive request (see
       archivesCurrent above). A root replacement migrates the host/tab in the success branch
       instead — until the doc write lands, the branch is still a member of the old family, and
       a failed write must not leave the client anchored on a root that does not exist. */
    if (archivesCurrent) switchToSession(String(saveRoot))
    /* Archive-first for NON-root removals: the Host's stale-write guard restores any
       session the incoming doc drops that is NOT archived yet (see src/host/mindmap.js
       writeMindmapDoc), so the pruned sessions must be archived BEFORE the doc write or
       the guard would resurrect them for up to a sync cycle. Root replacements (prevRoot)
       retire the old root by writing a fresh doc file + alias stub in the SAME request and
       keep the archive-after-write contract (a failed write must not orphan the map). */
    const isRootReplacement = prevRoot !== undefined
    const archivePruned = () => Promise.all(plan.archiveIds.map(id => archiveSessionRef.current(String(id)).catch(() => {})))
    /* Archive-first has made a non-root removal IRREVERSIBLE before the write: retry a
       transient 409 (concurrent root replacement / lock contention) once — it materially
       narrows the "failed write = branch still removed" window without masking real errors. */
    const saveWithRetry = () => saveDocRef.current(saveRoot, next, undefined, prevRoot)
      .catch((error) => {
        if (error?.status === 409) return saveDocRef.current(saveRoot, next, undefined, prevRoot)
        throw error
      })
    const beforeWrite = isRootReplacement ? undefined : archivePruned()
    Promise.resolve(beforeWrite)
      .then(() => saveWithRetry())
      .then((written) => {
        /* Adopt the Host's canonical doc (it may have clamped next or restored
           a session): client memory converges to server truth so a later
           structural write can never clobber from a stale copy. */
        if (written?.doc !== null && written?.doc !== undefined && mountedRef.current) {
          setDoc(written.doc)
          lastFingerprintRef.current = mindmapDocFingerprint(written.doc)
        }
        /* The moved document is now on disk (and the Host wrote the old root's alias stub in the
           same request): migrate this open family to the new root in one step — host body key,
           docked tab and persisted snapshot — before archiving the retired root. */
        if (isRootReplacement && mountedRef.current) reanchorTo(String(saveRoot))
        return isRootReplacement ? archivePruned() : undefined
      })
      .then(() => {
        if (!mountedRef.current) return
        setArchiveBranchTarget(null)
        mindmapRegistry.markDirty()
        showNotice(translate('mindmap.branchArchived'))
      })
      .catch((error) => {
        if (!mountedRef.current) return
        /* Non-root archive-first removals are NOT rollback-able: the branches
           are already archived server-side, so restoring the in-memory doc is
           a ghost the next sync overwrites anyway, and the user would see
           "failed" while the branches actually vanish. Adopt the Host's
           CURRENT truth (its reconcile prunes the archived sessions) and close
           the dialog with an honest notice. Root replacements archive AFTER
           the write, so their rollback stays valid. */
        if (isRootReplacement) {
          setDoc(prev => (prev === next ? base : prev))
          lastFingerprintRef.current = mindmapDocFingerprint(base)
          setArchiveBranchError(error instanceof Error ? error.message : String(error))
          return
        }
        setArchiveBranchTarget(null)
        const adoptRoot = String(saveRoot)
        /* Family-generation guard: the reload is async and the map body stays mounted
           across family switches (mountedRef is always true while the body is open), so a
           stale reload could overwrite the NEW family's view and pollute rootIdRef —
           stranding the periodic sync on the old family. Apply the doc only when the family
           is unchanged. */
        const reloadFamily = String(rootIdRef.current ?? rootId)
        void Promise.resolve(loadDocRef.current(adoptRoot)).then((payload) => {
          if (!mountedRef.current) return
          if (String(rootIdRef.current ?? '') !== reloadFamily) return
          const loaded = payload?.doc
          if (loaded !== null && loaded !== undefined && (loaded.sessions ?? []).length > 0) {
            lastFingerprintRef.current = mindmapDocFingerprint(loaded)
            setDoc(loaded)
            if (String(loaded.rootSessionId) !== adoptRoot) reanchorTo(String(loaded.rootSessionId))
          }
          showNoticeError(translate('mindmap.archive.writeFailed', { message: error instanceof Error ? error.message : String(error) }))
        }).catch(() => {
          if (mountedRef.current) showNoticeError(translate('mindmap.archive.writeFailed', { message: error instanceof Error ? error.message : String(error) }))
        })
      })
      .finally(() => {
        savingRef.current -= 1
        forkingRef.current = false
        if (mountedRef.current) setArchiveBranchBusy(false)
        if (mountedRef.current && foldQueueRef.current.length > 0) drainFoldRef.current?.()
      })
  }, [archiveBranchBusy, archiveBranchTarget, doc, rootId, sessionId, showNotice])

  const startArchiveAll = useCallback(() => {
    setArchiveError(null)
    setArchiveConfirmText('')
    setArchiveTarget({
      title: doc?.rootTitle
        || (rootId !== null ? (list.titles[rootId] ?? '') : '')
        || '',
    })
  }, [doc, list, rootId])
  const closeArchive = useCallback(() => {
    if (archiveBusy) return
    setArchiveTarget(null)
    setArchiveError(null)
    setArchiveConfirmText('')
  }, [archiveBusy])
  const confirmArchive = useCallback(() => {
    if (forkingRef.current || archiveBusy || archiveTarget === null) return
    /* Double insurance: archiving the whole map requires the user to have
       manually typed "yes" (trimmed, case-insensitive) into the confirm
       field — the dialog's confirm button is disabled until then. */
    if (archiveConfirmText.trim().toLowerCase() !== 'yes') return
    forkingRef.current = true
    setArchiveBusy(true)
    setArchiveError(null)
    localWriteSeqRef.current += 1
    savingRef.current += 1
    const run = async () => {
      const root = rootIdRef.current ?? rootId
      /* Build the id set from the LATEST doc (docRef), not the render-time
         closure: a branch folded by a sync while the confirm dialog was open
         must be archived with the whole map, or it would resurface as an
         ordinary session right after the doc delete and the hider drops it. */
      const latestDoc = docRef.current ?? doc
      const ids = [root]
      for (const s of latestDoc?.sessions ?? []) ids.push(s?.sessionId)
      const unique = [...new Set(ids)].filter(id => id !== undefined && id !== null && id !== '')
      /* Do NOT switch the chat to the root first: the root is archived moments
         later, which would leave the conversation on a doomed session — the
         harness settles the current session on its own once the archive lands. */
      for (const id of unique) await archiveSessionRef.current(String(id)).catch(() => {})
      if (root !== null && root !== undefined) {
        await deleteDocRef.current(String(root))
        /* The map is gone: drop its remembered last-selected session so a
           stale entry never lingers (the archived root can never reopen). */
        removeMindmapLastSession(String(root))
      }
      mindmapRegistry.markDirty()
      /* The document is gone: the explorer drops the tab (a later sync could
         resurrect the doc from the root's log). */
      onDocGoneRef.current?.()
    }
    run()
      .then(() => {
        if (!mountedRef.current) return
        setArchiveBusy(false)
        setArchiveTarget(null)
        showNotice(translate('mindmap.archivedAll'))
      })
      .catch((error) => {
        if (!mountedRef.current) return
        setArchiveBusy(false)
        setArchiveError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        savingRef.current -= 1
        forkingRef.current = false
        if (mountedRef.current && foldQueueRef.current.length > 0) drainFoldRef.current?.()
      })
  }, [archiveBusy, archiveTarget, archiveConfirmText, doc, rootId, sessionId, showNotice])

  const startDelete = useCallback(() => {
    if (menu === null || menu.kind !== 'card') return
    /* Pre-compute the plan so the dialog can warn when the CURRENT session is
       among the pruned subtree sessions (it will be archived and the view
       switched away). */
    const plan = mindmapDeletePlan(doc, String(menu.sessionId), menu.turnSeq, menu.empty === true)
    setMenu(null)
    setDeleteError(null)
    if (plan === null) {
      /* The target card is not in the doc anymore (a concurrent sync removed
         it): say so instead of opening a dialog with nothing to delete. */
      showNoticeError(translate('mindmap.delete.missing'))
      return
    }
    if (plan.lastSession === true) {
      /* Mirror startArchiveBranch: deleting the last remaining session is
         impossible (a map can never reach 0 sessions) — pre-block with the
         notice instead of opening a dialog that can only fail on confirm. */
      showNoticeError(translate('mindmap.delete.lastSession'))
      return
    }
    setDeleteTarget({
      sessionId: String(menu.sessionId),
      turnSeq: menu.turnSeq,
      empty: menu.empty === true,
      label: menu.empty
        ? translate('mindmap.pending')
        /* A folded card's delete truncates from the run's first card — the
           dialog names the whole run so the scope is explicit. */
        : menu.foldCount !== undefined
          ? translate('mindmap.folded', { n: menu.foldCount })
          : mindmapClip(String(menu.question ?? menu.sessionTitle ?? ''), 20),
      /* The current session is warned when it will be archived: a pruned
         subtree session, or the replaced session of a truncation. */
      willArchiveCurrent: plan !== null && plan.lastSession !== true && (
        (plan.archiveIds ?? []).includes(String(sessionId))
        || (plan.replaced !== null && String(plan.replaced.sessionId) === String(sessionId))),
    })
  }, [doc, menu, sessionId, showNoticeError])
  const closeDelete = useCallback(() => {
    if (deleteBusy) return
    setDeleteTarget(null)
    setDeleteError(null)
  }, [deleteBusy])
  /* Summarize / regenerate ONE card's AI summary: the Host runs the LLM call synchronously and
     persists the new summary; the card updates optimistically here. In-flight sync responses
     issued before the write are dropped so the fresh summary cannot flicker away. Shared by the
     right-click menu entry and the card's own bottom-right 总结卡片 hover pill — STABLE identity
     (refs only) so the memoized cards keep their memo. */
  const requestSummarizeCard = useCallback((sessionId, seq) => {
    const target = String(sessionId)
    const turnSeq = Number(seq)
    /* Local in-flight marker: the Host's synchronous regenerate never enters
       its background in-flight set, so the status row tracks it here (removed
       on settle below). */
    setManualSummarizing(prev => prev.some(p => String(p.sessionId) === target && Number(p.seq) === turnSeq)
      ? prev
      : [...prev, { sessionId: target, seq: turnSeq }])
    showNotice(translate('mindmap.summary.regenerating'))
    /* Arm the sync guard for the whole LLM round-trip (up to 25 s): a periodic
       sync resolving mid-call must not roll back the optimistic summary. No
       forkingRef gate here — blocking forks for the whole call would be worse. */
    savingRef.current += 1
    Promise.resolve(regenerateMindmapSummary(target, turnSeq, summaryConfigRef.current))
      .then((payload) => {
        if (payload?.ok === true && typeof payload.summary === 'string') {
          /* The Host persisted the summary. Apply the optimistic update only while the card's
             family is still the one on screen: a family switch mid-call must not overwrite the
             new map's doc with the old one (the next sync would correct it, but the wrong map
             would flash). Built from the CURRENT doc (docRef) so a sync that landed during the
             call is never rolled back. */
          const currentDoc = docRef.current
          if (currentDoc !== null && familyIdsRef.current.includes(target)) {
            const next = {
              ...currentDoc,
              sessions: currentDoc.sessions.map(s =>
                String(s?.sessionId) !== target
                  ? s
                  : { ...s, turns: (s?.turns ?? []).map(t =>
                    t !== null && t !== undefined && Number(t?.seq) === turnSeq
                      ? { ...t, summary: payload.summary }
                      : t) }),
            }
            localWriteSeqRef.current += 1
            setDoc(next)
            lastFingerprintRef.current = mindmapDocFingerprint(next)
          }
          showNotice(translate('mindmap.summary.regenerated'))
        } else {
          const key = payload?.code === 'no-model'
            ? 'mindmap.summary.fail.noModel'
            : payload?.code === 'turn-gone'
              ? 'mindmap.summary.fail.turnGone'
              : 'mindmap.summary.fail.generationFailed'
          showNoticeError(translate('mindmap.summary.regenerateFailed', { message: translate(key) }))
        }
      })
      .catch((error) => {
        showNoticeError(translate('mindmap.summary.regenerateFailed', { message: error?.message ?? String(error) }))
      })
      .finally(() => {
        savingRef.current -= 1
        if (mountedRef.current) {
          setManualSummarizing(prev => prev.filter(p => !(String(p.sessionId) === target && Number(p.seq) === turnSeq)))
        }
      })
  }, [showNotice, showNoticeError])
  /* Right-click a card → 重新生成摘要: close the menu, then the shared call. */
  const regenerateSummary = useCallback(() => {
    if (menu === null || menu.kind !== 'card' || !Number.isSafeInteger(menu.turnSeq)) return
    const target = String(menu.sessionId)
    const turnSeq = Number(menu.turnSeq)
    setMenu(null)
    requestSummarizeCard(target, turnSeq)
  }, [menu, requestSummarizeCard])
  /* Toolbar → regenerate all summaries: count the doc's turns, confirm (token
     cost is transparent), then ask the Host to force-enqueue every turn. Old
     summaries stay until the new ones land; the per-card generating status
     arrives via the sync response, so no optimistic doc change is needed. */
  const startRegenerateAll = useCallback(() => {
    if (doc === null) return
    let count = 0
    for (const s of doc.sessions ?? []) {
      for (const t of s?.turns ?? []) {
        if (t !== null && t !== undefined && Number.isSafeInteger(t?.seq)) count += 1
      }
    }
    if (count === 0) {
      showNotice(translate('mindmap.summary.regenerateAll.empty'))
      return
    }
    setRegenerateAllError(null)
    setRegenerateAllTarget({ mode: 'cards', count })
  }, [doc, showNotice])
  /* Toolbar → regenerate all SESSION summaries: count the sessions that have at
     least one completed turn (the Host's own predicate), confirm, then let the
     Host park every one of them in its pending set. No card summary is
     recalculated and no stored session summary is cleared locally — the old
     paragraph stays on each head card until its replacement lands, and the
     per-session "正在总结中…" status arrives via the sync response. */
  const startRegenerateAllSessions = useCallback(() => {
    if (doc === null) return
    let count = 0
    for (const s of doc.sessions ?? []) {
      const turns = s?.turns ?? []
      if (turns.some(t => t !== null && t !== undefined && Number.isSafeInteger(t?.seq))) count += 1
    }
    if (count === 0) {
      showNotice(translate('mindmap.sessionSummary.regenerateAll.empty'))
      return
    }
    setRegenerateAllError(null)
    setRegenerateAllTarget({ mode: 'sessions', count })
  }, [doc, showNotice])
  const closeRegenerateAll = useCallback(() => {
    if (regenerateAllBusy) return
    setRegenerateAllTarget(null)
    setRegenerateAllError(null)
  }, [regenerateAllBusy])
  const confirmRegenerateAll = useCallback(() => {
    if (regenerateAllBusy || regenerateAllTarget === null) return
    const root = rootIdRef.current ?? rootId
    if (root === null) return
    /* 'sessions' = session-level summaries only (no local doc write at all);
       'cards' = every card summary, with the session summaries cleared. */
    const sessionsMode = regenerateAllTarget.mode === 'sessions'
    setRegenerateAllBusy(true)
    setRegenerateAllError(null)
    /* Arm the sync guard for the whole Host round-trip in CARDS mode only: the
       optimistic session-summary clear below must not be rolled back by a stale
       sync. Sessions mode changes nothing locally, so a sync may land freely. */
    if (!sessionsMode) savingRef.current += 1
    Promise.resolve(sessionsMode
      ? regenerateAllSessionSummaries(root, summaryConfigRef.current)
      : regenerateAllMindmapSummaries(root, summaryConfigRef.current))
      .then((payload) => {
        if (payload?.ok === true) {
          if (!sessionsMode) {
            /* The Host cleared every session summary (they auto-regenerate after
               the card batch); mirror that locally so the head cards drop their
               stale paragraphs immediately. */
            const currentDoc = docRef.current
            if (currentDoc !== null) {
              const next = {
                ...currentDoc,
                sessions: currentDoc.sessions.map(s => {
                  if (s === null || s === undefined) return s
                  if (typeof s.summary === 'string' && s.summary !== '') {
                    const copy = { ...s }
                    delete copy.summary
                    return copy
                  }
                  return s
                }),
              }
              localWriteSeqRef.current += 1
              setDoc(next)
              lastFingerprintRef.current = mindmapDocFingerprint(next)
            }
          }
          const count = Number.isSafeInteger(payload.count) ? payload.count : regenerateAllTarget.count
          showNotice(sessionsMode
            ? translate('mindmap.sessionSummary.regenerateAll.started', { n: count })
            : translate('mindmap.summary.regenerateAll.started', { n: count }))
        } else {
          /* Defensive: the Host's regenerate endpoints normally throw (HTTP
             error) instead of answering ok:false, but never show an empty
             message when a code is absent. */
          const code = payload?.code === 'no-model'
            ? 'mindmap.summary.fail.noModel'
            : payload?.code === 'session-gone'
              ? 'mindmap.sessionSummary.fail.sessionGone'
              : payload?.code === 'turn-gone'
                ? 'mindmap.summary.fail.turnGone'
                : 'mindmap.summary.fail.generationFailed'
          const message = translate(code)
          showNoticeError(sessionsMode
            ? translate('mindmap.sessionSummary.regenerateAll.failed', { message })
            : translate('mindmap.summary.regenerateAll.failed', { message }))
        }
      })
      .catch((error) => {
        const message = error?.message ?? String(error)
        showNoticeError(sessionsMode
          ? translate('mindmap.sessionSummary.regenerateAll.failed', { message })
          : translate('mindmap.summary.regenerateAll.failed', { message }))
      })
      .finally(() => {
        if (!sessionsMode) savingRef.current -= 1
        if (mountedRef.current) {
          setRegenerateAllBusy(false)
          setRegenerateAllTarget(null)
        }
      })
  }, [regenerateAllBusy, regenerateAllTarget, rootId, showNotice, showNoticeError])
  /* Send ONE summarize-session request: ready sessions return synchronously ('done' —
     optimistic doc update); sessions with missing or in-flight card summaries return 'waiting' —
     the Host generates the missing ones and finishes the session summary in the background,
     which the waiting effect below picks up from a later sync. The caller has already
     established that nothing else is in flight (see requestSummarizeSession / the queue drain). */
  const runSummarizeSession = useCallback((sessionId) => {
    const target = String(sessionId)
    /* Written synchronously (not via a render mirror): the queue gate must never
       see a stale "idle" in the same tick this request starts. */
    sessionSummaryBusyIdRef.current = target
    setSessionSummaryBusyId(target)
    showNotice(translate('mindmap.sessionSummary.generating'))
    /* Arm the sync guard for the whole LLM round-trip (up to 25 s): a sync
       resolving mid-call must not roll back the optimistic session summary. */
    savingRef.current += 1
    Promise.resolve(summarizeMindmapSession(target, summaryConfigRef.current))
      .then((payload) => {
        if (payload?.ok === true && payload.status === 'done' && typeof payload.summary === 'string') {
          /* No result dialog (user decision): the head card shows the summary
             immediately via the optimistic doc update. */
          const currentDoc = docRef.current
          if (currentDoc !== null) {
            const next = {
              ...currentDoc,
              sessions: currentDoc.sessions.map(s =>
                String(s?.sessionId) !== target
                  ? s
                  : { ...s, summary: payload.summary }),
            }
            localWriteSeqRef.current += 1
            setDoc(next)
            lastFingerprintRef.current = mindmapDocFingerprint(next)
          }
        } else if (payload?.ok === true && payload.status === 'waiting') {
          /* Capture the CURRENT summary as the baseline: the Host regenerates it
             in the background, so "a different non-empty summary landed" is the
             completion signal (the queue drain gates on this waiting state). */
          const owner = (docRef.current?.sessions ?? []).find(s => String(s?.sessionId) === target)
          const baseline = typeof owner?.summary === 'string' ? owner.summary : ''
          const next = { id: target, baseline }
          sessionSummaryWaitingRef.current = next
          setSessionSummaryWaiting(next)
          showNotice(translate('mindmap.sessionSummary.waiting'))
        } else if (payload?.ok === true && payload.status === 'empty') {
          showNotice(translate('mindmap.sessionSummary.empty'))
        } else {
          const key = payload?.code === 'no-model'
            ? 'mindmap.summary.fail.noModel'
            : payload?.code === 'session-gone'
              ? 'mindmap.sessionSummary.fail.sessionGone'
              : 'mindmap.summary.fail.generationFailed'
          showNoticeError(translate('mindmap.sessionSummary.failed', { message: translate(key) }))
        }
      })
      .catch((error) => {
        showNoticeError(translate('mindmap.sessionSummary.failed', { message: error?.message ?? String(error) }))
      })
      .finally(() => {
        savingRef.current -= 1
        /* Clear the ref FIRST (the queue drain reads it) — the state update only
           drives rendering. */
        sessionSummaryBusyIdRef.current = null
        if (mountedRef.current) setSessionSummaryBusyId(null)
      })
  }, [showNotice, showNoticeError])
  /* Session head hover button / right-click menu entry: run the request when nothing else
     is summarizing, otherwise PARK it in the FIFO queue — dropping the click (the previous
     single-flight guard) made a second card's summarize action look broken. STABLE identity
     (refs only) so the memoized head cards keep their memo. */
  const requestSummarizeSession = useCallback((sessionId) => {
    const target = String(sessionId)
    const busy = sessionSummaryBusyIdRef.current
    const waiting = sessionSummaryWaitingRef.current
    if ((busy !== null && String(busy) === target)
      || (waiting !== null && String(waiting.id) === target)
      || sessionSummaryQueueRef.current.some(id => String(id) === target)) {
      showNotice(translate('mindmap.sessionSummary.pending'))
      return
    }
    if (busy !== null || waiting !== null || sessionSummaryQueueRef.current.length > 0) {
      sessionSummaryQueueRef.current = [...sessionSummaryQueueRef.current, target]
      setSessionSummaryQueue(sessionSummaryQueueRef.current)
      showNotice(translate('mindmap.sessionSummary.queued.notice', { n: sessionSummaryQueueRef.current.length }))
      return
    }
    runSummarizeSession(target)
  }, [runSummarizeSession, showNotice])
  /* Queue drain: start the next parked session summary, one at a time, and only when the
     PREVIOUS one is really over. A 'waiting' response comes back immediately while the Host
     keeps generating in the background, so gating on the HTTP round-trip alone (busy ===
     null) would fire the next call in parallel with it; `sessionSummaryWaiting` clears only
     once that session's summary lands in the doc (or the 5-minute stall timeout fires).
     Entries whose session left the doc family (deleted / archived) are dropped silently.
     `doc` is a dependency so a family switch re-runs the gate once the new doc loads (the
     body is a cheap array filter and a no-op while the queue is empty). */
  useEffect(() => {
    if (sessionSummaryQueue.length === 0) return
    if (doc === null) return
    const alive = sessionSummaryQueue.filter(id => familyIdsRef.current.includes(String(id)))
    if (alive.length !== sessionSummaryQueue.length) {
      sessionSummaryQueueRef.current = alive
      setSessionSummaryQueue(alive)
      return
    }
    if (sessionSummaryBusyId !== null || sessionSummaryWaiting !== null) return
    const [next, ...rest] = sessionSummaryQueue
    sessionSummaryQueueRef.current = rest
    setSessionSummaryQueue(rest)
    runSummarizeSession(next)
  }, [doc, sessionSummaryQueue, sessionSummaryBusyId, sessionSummaryWaiting, runSummarizeSession])
  /* Right-click menu entry: close the menu first, then the shared call. */
  const startSummarizeSession = useCallback(() => {
    if (menu === null || menu.kind !== 'head') return
    const target = String(menu.sessionId)
    setMenu(null)
    requestSummarizeSession(target)
  }, [menu, requestSummarizeSession])
  /* Waiting completion: the Host's background job for this session ended when EITHER a new
     summary landed (non-empty, different from the baseline captured at request time) OR the
     Host-reported pending/running set released the session after listing it. Neither alone
     suffices: the value check cannot see a regeneration with identical text, the set check
     cannot see a job that finished before the next sync. `seen` latches the release so an
     early (pre-job) sync with an empty set never counts. A 5-minute stall (generation failed
     and cooled down, or the map closed) surfaces as a timeout notice and releases the queue. */
  useEffect(() => {
    if (sessionSummaryWaiting === null) return undefined
    const id = String(sessionSummaryWaiting.id)
    const session = (doc?.sessions ?? []).find(s => s !== null && s !== undefined && String(s.sessionId) === id)
    const summary = session !== undefined && typeof session.summary === 'string' ? session.summary : ''
    const hostHas = sessionSummarizing.some(item => String(item) === id)
    const seen = sessionSummaryWaiting.seen === true || hostHas
    if ((summary !== '' && summary !== sessionSummaryWaiting.baseline) || (seen && !hostHas)) {
      /* The job is over: clear the gate so the queue drain (which gates on this
         same waiting state) may start the next parked session. */
      sessionSummaryWaitingRef.current = null
      setSessionSummaryWaiting(null)
      return undefined
    }
    if (seen && sessionSummaryWaiting.seen !== true) {
      /* Latch the observation (no clear yet): only a LATER payload that drops the
         session counts as the job ending. */
      const next = { ...sessionSummaryWaiting, seen: true }
      sessionSummaryWaitingRef.current = next
      setSessionSummaryWaiting(next)
      return undefined
    }
    const timer = window.setTimeout(() => {
      if (mountedRef.current) {
        sessionSummaryWaitingRef.current = null
        setSessionSummaryWaiting(null)
        showNoticeError(translate('mindmap.sessionSummary.timeout'))
      }
    }, 5 * 60 * 1000)
    return () => clearTimeout(timer)
  }, [doc, sessionSummaryWaiting, sessionSummarizing, showNoticeError])
  /* Escape closes the archive / delete / archive-branch / regenerate-all
     confirm dialogs (rename and the context menu handle their own). Those four
     have no Escape handling of their own, so the view supplies it. */
  useEffect(() => {
    if (archiveTarget === null && deleteTarget === null && archiveBranchTarget === null && regenerateAllTarget === null) return undefined
    const onKeyDown = event => {
      if (event.key !== 'Escape') return
      closeArchive()
      closeDelete()
      closeArchiveBranch()
      closeRegenerateAll()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [archiveTarget, closeArchive, closeDelete, deleteTarget, archiveBranchTarget, closeArchiveBranch, regenerateAllTarget, closeRegenerateAll])
  const confirmDelete = useCallback(() => {
    if (forkingRef.current || deleteBusy || deleteTarget === null) return
    const root = rootIdRef.current ?? rootId
    const base = docRef.current ?? doc
    if (root === null || base === null) return
    /* Same stale-closure rule as confirmArchiveBranch: rebuild the plan from docRef, not the
       render-time closure, so a sync that landed while the dialog was open survives. */
    const plan = mindmapDeletePlan(base, deleteTarget.sessionId, deleteTarget.turnSeq, deleteTarget.empty)
    if (plan === null) { setDeleteError(translate('mindmap.delete.missing')); return }
    if (plan.lastSession === true) { setDeleteError(translate('mindmap.delete.lastSession')); return }
    forkingRef.current = true
    setDeleteBusy(true)
    setDeleteError(null)
    localWriteSeqRef.current += 1
    savingRef.current += 1
    let forkedChildId = null
    const next = { ...base }
    /* Hoisted to the FUNCTION scope: the .catch below reads these after the .then callback
       settled. Declaring them inside the .then would throw ReferenceError on every failure
       path (a sibling .catch cannot see the .then's block scope), silently disabling the
       write-failure contract — same shape as confirmArchiveBranch's declarations. */
    let saveRoot = String(root)
    let prevRoot = undefined
    /* A truncation of the ANCHOR session makes the fork child the doc's new root (and the
       map file moves to it): it must not get the branch " ›" suffix (forkAt renames branch
       children to it), so the child is told it is replacing the root. A whole-session
       removal of the anchor re-anchors to the first remaining session. Both retire the old
       root's doc file via prevSessionId. */
    const isRootReplacement = plan.replaced !== null && String(plan.replaced.sessionId) === String(root)
    Promise.resolve(
      plan.replaced === null
        ? null
        : forkAtRef.current(String(plan.replaced.sessionId), plan.replaced.forkAt, isRootReplacement))
      .then(async (childId) => {
        if (plan.replaced !== null) {
          /* A truncation fork succeeded: swap the replaced session's entry to the fork child.
             The kept cards keep their display numbers (the fork child's seed carries the same
             turn/end seqs), and every surviving session that hung off it re-anchors to it. */
          if (childId === null || childId === undefined) throw new Error(translate('mindmap.delete.missing'))
          forkedChildId = String(childId)
          const replacedId = String(plan.replaced.sessionId)
          next.sessions = plan.sessions.map(s =>
            String(s?.sessionId) === replacedId ? { ...s, sessionId: forkedChildId } : s)
          next.sessions = next.sessions.map(s =>
            String(s?.parentSessionId) === replacedId ? { ...s, parentSessionId: forkedChildId } : s)
          if (isRootReplacement) next.rootSessionId = forkedChildId
          /* Nothing records which turns were cut: the truncated session's log just lacks the
             removed turns and the old session (plus every pruned subtree session) is archived.
             A failed archive may legitimately resurrect the old session or leak a pruned
             session into the sidebar (ACCEPTED — see docs/mindmap-notes.md). */
        } else {
          /* Whole-session removal: prune the session entry; the session (and
             its subtree) is archived. A failed archive may resurrect the
             placeholder later (ACCEPTED). */
          next.sessions = plan.sessions
        }
        /* Re-anchor when the anchor session itself was removed. A root REPLACEMENT already
           established the fork child as the new root above (next.rootSessionId =
           forkedChildId): retire the old root's doc file via prevSessionId directly, instead
           of re-deriving the anchor from the sessions array. The top-level sort can move the
           anchor, so the fallback is the first surviving TOP-LEVEL session in display order. */
        if (isRootReplacement) {
          saveRoot = forkedChildId
          prevRoot = String(root)
        } else if (!next.sessions.some(s => String(s?.sessionId) === String(saveRoot))) {
          const anchor = mindmapTopLevelOrder(next)[0]
          if (anchor !== undefined && anchor !== null && anchor !== '') {
            next.rootSessionId = String(anchor)
            saveRoot = String(anchor)
            prevRoot = String(root)
          }
        }
        next.next = plan.next
        next.updatedAt = Date.now()
        setDoc(next)
        lastFingerprintRef.current = mindmapDocFingerprint(next)
        /* Same archive-first contract as confirmArchiveBranch (src/host/mindmap.js
           writeMindmapDoc resurrects anything the doc drops but is not archived yet), here
           covering the pruned subtree AND the replaced session; root replacements (prevRoot)
           keep archive-after-write — for a truncation that archive is the only durability
           step, and a failed write must never leave the map without a root doc. */
        const archiveIds = [...plan.archiveIds]
        if (plan.replaced !== null) archiveIds.push(String(plan.replaced.sessionId))
        const archiveRetired = () => Promise.all(archiveIds.map(id => archiveSessionRef.current(String(id)).catch(() => {})))
        if (prevRoot === undefined) await archiveRetired()
        /* Same one-shot 409 retry as confirmArchiveBranch: archive-first already made this
           removal irreversible, so retry once to narrow the "failed write = gone" window. */
        let written
        for (let attempt = 0; ; attempt += 1) {
          try {
            written = await saveDocRef.current(saveRoot, next, undefined, prevRoot)
            break
          } catch (error) {
            if (attempt === 0 && error?.status === 409) continue
            throw error
          }
        }
        if (prevRoot !== undefined) await archiveRetired()
        /* Same canonical-doc adoption as confirmArchiveBranch: client memory converges to
           server truth so a later structural write cannot clobber from a stale copy. */
        if (written?.doc !== null && written?.doc !== undefined && mountedRef.current) {
          setDoc(written.doc)
          lastFingerprintRef.current = mindmapDocFingerprint(written.doc)
        }
        if (!mountedRef.current) return
        if (String(saveRoot) !== String(root)) reanchorTo(String(saveRoot))
        /* Close the dialog before the notice and any session switch. */
        setDeleteTarget(null)
        mindmapRegistry.markDirty()
        /* Switch the chat (and the map highlight) to the truncated session,
           or back to the root when the current one was archived. switchToSession
           (not openSessionRef) also records the last-selected session. */
        if (forkedChildId !== null) {
          switchToSession(forkedChildId)
        } else if ((plan.archiveIds ?? []).includes(String(sessionId))) {
          switchToSession(String(saveRoot))
        }
        showNotice(forkedChildId !== null ? translate('mindmap.truncated') : translate('mindmap.deleted'))
      })
      .catch((error) => {
        if (!mountedRef.current) return
        /* Non-root removals archive BEFORE the write, so a persistent write failure is NOT
           rollback-able: faking an in-memory rollback would be overwritten by the next sync
           (which drops the archived sessions), and archiving the freshly forked child — the
           ONLY carrier of the preserved turns — would turn "delete one card" into "delete the
           whole branch". Adopt the Host's CURRENT truth (its reconcile prunes the archived
           sessions and re-parents their children) and close the dialog with an honest notice;
           the forked child (if the fork landed) stays as the preserved copy. Root replacements
           (prevRoot) archive AFTER the write, so their rollback stays valid and the child is
           simply re-adopted later. */
        if (prevRoot !== undefined) {
          setDoc(prev => (prev === next ? base : prev))
          lastFingerprintRef.current = mindmapDocFingerprint(base)
          setDeleteError(error instanceof Error ? error.message : String(error))
          return
        }
        setDeleteTarget(null)
        const adoptRoot = String(saveRoot)
        /* Same family-generation guard as confirmArchiveBranch: the reload is async, so apply
           the doc only when rootIdRef still names the family the reload was issued for. */
        const reloadFamily = String(rootIdRef.current ?? rootId)
        void Promise.resolve(loadDocRef.current(adoptRoot)).then((payload) => {
          if (!mountedRef.current) return
          if (String(rootIdRef.current ?? '') !== reloadFamily) return
          const loaded = payload?.doc
          if (loaded !== null && loaded !== undefined && (loaded.sessions ?? []).length > 0) {
            lastFingerprintRef.current = mindmapDocFingerprint(loaded)
            setDoc(loaded)
            if (String(loaded.rootSessionId) !== adoptRoot) reanchorTo(String(loaded.rootSessionId))
          }
          showNoticeError(translate('mindmap.delete.writeFailed', { message: error instanceof Error ? error.message : String(error) }))
        }).catch(() => {
          if (mountedRef.current) showNoticeError(translate('mindmap.delete.writeFailed', { message: error instanceof Error ? error.message : String(error) }))
        })
      })
      .finally(() => {
        savingRef.current -= 1
        forkingRef.current = false
        if (mountedRef.current) setDeleteBusy(false)
        if (mountedRef.current && foldQueueRef.current.length > 0) drainFoldRef.current?.()
      })
  }, [deleteBusy, deleteTarget, doc, rootId, sessionId, showNotice])

  /* ---------- top-level session drag sort ---------- */
  /* The LEFTMOST session heads (top-level sessions only, and only when there is more than one)
     can be held and dragged vertically to reorder their whole branches. The document order is
     the source of truth: dropping writes the same full document through saveDoc, so the Host's
     stale-write guard and the sync cache keep their existing protection. Pointer-frequency state
     lives in sortDragRef; the only React state is the source id that dims the moved branch. */
  useEffect(() => {
    if (phase.status !== 'ready') return undefined
    const viewportEl = viewportRef.current
    if (viewportEl === null) return undefined

    const viewportRect = () => viewportEl.getBoundingClientRect()
    const insideViewport = (x, y, rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
    const releasePointer = (d) => {
      if (d === null || d === undefined) return
      try {
        if (typeof viewportEl.hasPointerCapture === 'function' && viewportEl.hasPointerCapture(d.pointerId)) {
          viewportEl.releasePointerCapture(d.pointerId)
        }
      } catch {
        /* pointer capture was already released */
      }
    }
    const cancelAutoPan = (d) => {
      if (d !== null && d !== undefined && d.autoRaf) {
        window.cancelAnimationFrame(d.autoRaf)
        d.autoRaf = 0
      }
    }
    const removeOverlay = (d) => {
      if (d === null || d === undefined) return
      cancelAutoPan(d)
      if (d.ghost) d.ghost.remove()
      if (d.chip) d.chip.remove()
      if (d.line) d.line.remove()
      d.ghost = null
      d.chip = null
      d.line = null
    }
    const finishCleanup = (d) => {
      removeOverlay(d)
      releasePointer(d)
      document.body.classList.remove('dsh-ws-mindmap-sort-dragging')
      if (d.mapRoot) d.mapRoot.classList.remove('dsh-ws-mindmap-sort-dragging-root')
      if (mountedRef.current) setSortDragSourceId(null)
      sortDragRef.current = null
    }
    const cancelSortDrag = () => {
      const d = sortDragRef.current
      if (d === null) return
      const wasDragging = d.phase === 'dragging'
      finishCleanup(d)
      if (wasDragging) lastSortDragEndRef.current = Date.now()
    }
    sortDragCancelRef.current = cancelSortDrag

    const createOverlay = (d) => {
      const headRect = d.headEl.getBoundingClientRect()
      const view = getView()
      const zoom = view !== null && Number.isFinite(view.zoom) && view.zoom > 0 ? view.zoom : 1
      const mapRoot = viewportEl.closest('.dsh-ws-mindmap')

      const ghost = document.createElement('div')
      ghost.className = 'dsh-ws-mindmap-sort-ghost'
      ghost.style.width = `${headRect.width}px`
      ghost.style.height = `${headRect.height}px`
      const clone = d.headEl.cloneNode(true)
      clone.classList.add('dsh-ws-mindmap-sort-ghost-card')
      clone.classList.remove(
        'dsh-ws-mindmap-node-hover',
        'dsh-ws-mindmap-node-hover-ancestor',
        'dsh-ws-mindmap-node-ancestor',
        'dsh-ws-mindmap-sort-source',
      )
      clone.removeAttribute('data-sort-draggable')
      clone.removeAttribute('data-sort-session')
      clone.setAttribute('aria-hidden', 'true')
      clone.setAttribute('tabindex', '-1')
      const actions = clone.querySelector('.dsh-ws-mindmap-head-actions')
      if (actions !== null) actions.remove()
      clone.style.position = 'absolute'
      clone.style.left = '0px'
      clone.style.top = '0px'
      clone.style.width = d.headEl.style.width || `${headRect.width / zoom}px`
      clone.style.height = d.headEl.style.height || `${headRect.height / zoom}px`
      clone.style.transform = `scale(${zoom})`
      clone.style.transformOrigin = '0 0'
      ghost.appendChild(clone)
      /* The map root owns --dsh-ws-mm-fold / --dsh-ws-mm-ai; the ghost lives on body, so copy
         them over to keep the cloned card's colors exact in both themes. */
      if (mapRoot !== null) {
        const computed = window.getComputedStyle(mapRoot)
        for (const name of ['--dsh-ws-mm-fold', '--dsh-ws-mm-ai']) {
          const value = computed.getPropertyValue(name)
          if (value !== '') ghost.style.setProperty(name, value)
        }
      }
      document.body.appendChild(ghost)

      const line = document.createElement('div')
      line.className = 'dsh-ws-mindmap-sort-line'
      document.body.appendChild(line)

      const chip = document.createElement('div')
      chip.className = 'dsh-ws-mindmap-sort-chip'
      chip.setAttribute('aria-hidden', 'true')
      document.body.appendChild(chip)

      d.ghost = ghost
      d.line = line
      d.chip = chip
      d.mapRoot = mapRoot
      document.body.classList.add('dsh-ws-mindmap-sort-dragging')
      if (mapRoot !== null) mapRoot.classList.add('dsh-ws-mindmap-sort-dragging-root')
    }

    const positionChip = (d, x, y) => {
      if (!d.chip) return
      const clampedX = Math.max(12, Math.min(window.innerWidth - 12, x))
      const below = y + 18
      const top = below > window.innerHeight - 40 ? y - 30 : below
      d.chip.style.left = `${clampedX}px`
      d.chip.style.top = `${top}px`
      d.chip.style.transform = 'translate(-50%, 0)'
    }

    const updateOverlay = (d) => {
      const rect = viewportRect()
      const inside = insideViewport(d.clientX, d.clientY, rect)
      if (d.ghost) {
        d.ghost.style.left = `${d.clientX - d.offsetX}px`
        d.ghost.style.top = `${d.clientY - d.offsetY}px`
      }
      if (!inside) {
        d.over = false
        d.targetIndex = undefined
        d.newTopOrder = undefined
        d.noop = true
        if (d.line) d.line.style.display = 'none'
        if (d.chip) d.chip.style.display = 'none'
        return
      }
      d.over = true
      const world = clientToWorld(d.clientX, d.clientY)
      if (world === null) {
        d.targetIndex = undefined
        d.newTopOrder = undefined
        d.noop = true
        if (d.line) d.line.style.display = 'none'
        return
      }
      let target = d.others.length
      for (let i = 0; i < d.others.length; i += 1) {
        const group = d.groupById.get(d.others[i])
        if (group !== undefined && world.y < group.headCenterY) {
          target = i
          break
        }
      }
      const newTopOrder = mindmapMoveTopLevelOrder(d.topOrder, d.sourceId, target)
      const noop = newTopOrder.length === d.topOrder.length
        && newTopOrder.every((id, i) => id === d.topOrder[i])
      d.targetIndex = target
      d.newTopOrder = newTopOrder
      d.noop = noop
      d.over = true
      const view = getView()
      if (d.line && view !== null) {
        let lineY
        if (target < d.others.length) {
          const group = d.groupById.get(d.others[target])
          lineY = group !== undefined ? group.headY - MINDMAP_ROW_GAP / 2 : undefined
        } else {
          const group = d.groupById.get(d.others[d.others.length - 1])
          lineY = group !== undefined ? group.lastRowBottomY + MINDMAP_ROW_GAP / 2 : undefined
        }
        if (lineY === undefined) {
          d.line.style.display = 'none'
        } else {
          const screenY = rect.top + view.ty + lineY * view.zoom
          const leftEdge = rect.left + view.tx + 40 * view.zoom
          const rightEdge = rect.left + view.tx + Math.max(80, d.layoutWidth - 40) * view.zoom
          const left = Math.max(rect.left + 4, leftEdge)
          const right = Math.min(rect.right - 4, rightEdge)
          if (screenY >= rect.top + 2 && screenY <= rect.bottom - 2 && right > left + 8) {
            d.line.style.display = 'block'
            d.line.style.top = `${screenY}px`
            d.line.style.left = `${left}px`
            d.line.style.width = `${right - left}px`
            d.line.toggleAttribute('data-noop', noop)
          } else {
            d.line.style.display = 'none'
            d.line.toggleAttribute('data-noop', noop)
          }
        }
      }
      if (d.chip) {
        const total = d.topOrder.length
        const n = target + 1
        d.chip.style.display = 'block'
        d.chip.toggleAttribute('data-noop', noop)
        d.chip.textContent = noop
          ? translate('mindmap.sort.samePosition', { n, total })
          : translate('mindmap.sort.position', { n, total })
        positionChip(d, d.clientX, d.clientY)
      }
    }

    const autoPanTick = () => {
      const d = sortDragRef.current
      if (d === null || d.phase !== 'dragging') return
      d.autoRaf = 0
      const rect = viewportRect()
      if (!insideViewport(d.clientX, d.clientY, rect)) return
      const topDist = d.clientY - rect.top
      const bottomDist = rect.bottom - d.clientY
      let dy = 0
      if (topDist < MINDMAP_SORT_EDGE) {
        dy = Math.ceil(MINDMAP_SORT_PAN_SPEED * (1 - Math.max(0, topDist) / MINDMAP_SORT_EDGE))
      } else if (bottomDist < MINDMAP_SORT_EDGE) {
        dy = -Math.ceil(MINDMAP_SORT_PAN_SPEED * (1 - Math.max(0, bottomDist) / MINDMAP_SORT_EDGE))
      }
      if (dy === 0) return
      const view = getView()
      if (view === null || d.layoutHeight * view.zoom <= rect.height) return
      panBy(0, dy)
      updateOverlay(d)
      d.autoRaf = window.requestAnimationFrame(autoPanTick)
    }
    const maybeAutoPan = (d) => {
      if (d.autoRaf) return
      const rect = viewportRect()
      if (!insideViewport(d.clientX, d.clientY, rect)) return
      const topDist = d.clientY - rect.top
      const bottomDist = rect.bottom - d.clientY
      if (topDist >= MINDMAP_SORT_EDGE && bottomDist >= MINDMAP_SORT_EDGE) return
      const view = getView()
      if (view === null || d.layoutHeight * view.zoom <= rect.height) return
      d.autoRaf = window.requestAnimationFrame(autoPanTick)
    }

    const applySortOrder = (newTopOrder) => {
      if (!mountedRef.current || forkingRef.current) return
      const root = rootIdRef.current
      const base = docRef.current
      if (root === null || base === null) return
      if (String(base.rootSessionId ?? '') !== String(root)) return
      const next = mindmapReorderTopSessions(base, newTopOrder)
      if (next === base) return
      forkingRef.current = true
      localWriteSeqRef.current += 1
      savingRef.current += 1
      docRef.current = next
      setDoc(next)
      lastFingerprintRef.current = mindmapDocFingerprint(next)
      Promise.resolve(saveDocRef.current(String(root), next))
        .catch((error) => {
          if (!mountedRef.current) return
          if (docRef.current === next) {
            docRef.current = base
            setDoc(base)
            lastFingerprintRef.current = mindmapDocFingerprint(base)
          }
          showNoticeError(translate('mindmap.sort.failed', { message: error instanceof Error ? error.message : String(error) }))
          if (error?.status === 409) {
            const reloadFamily = String(rootIdRef.current ?? root)
            void Promise.resolve(loadDocRef.current(reloadFamily)).then((payload) => {
              if (!mountedRef.current) return
              if (String(rootIdRef.current ?? '') !== reloadFamily) return
              const loaded = payload?.doc
              if (loaded !== null && loaded !== undefined && (loaded.sessions ?? []).length > 0) {
                lastFingerprintRef.current = mindmapDocFingerprint(loaded)
                setDoc(loaded)
                if (String(loaded.rootSessionId) !== reloadFamily) reanchorTo(String(loaded.rootSessionId))
              }
            }).catch(() => { /* the next sync retries */ })
          }
        })
        .finally(() => {
          savingRef.current -= 1
          forkingRef.current = false
          if (mountedRef.current && foldQueueRef.current.length > 0) drainFoldRef.current?.()
        })
    }

    const startDrag = (event) => {
      const d = sortDragRef.current
      if (d === null || d.phase !== 'pending') return
      if (forkingRef.current) {
        sortDragRef.current = null
        return
      }
      const docNow = docRef.current
      const layoutNow = layoutRef.current
      if (docNow === null || layoutNow === null || rootIdRef.current === null) {
        sortDragRef.current = null
        return
      }
      const topOrder = mindmapTopLevelOrder(docNow)
      if (topOrder.length < 2 || !topOrder.includes(d.sourceId)) {
        sortDragRef.current = null
        return
      }
      const groups = mindmapTopLevelGroups(docNow, layoutNow)
      const groupById = new Map(groups.map(group => [group.id, group]))
      if (groups.length !== topOrder.length || topOrder.some(id => !groupById.has(id))) {
        sortDragRef.current = null
        return
      }
      d.phase = 'dragging'
      d.topOrder = topOrder
      d.others = topOrder.filter(id => id !== d.sourceId)
      d.groupById = groupById
      d.layoutWidth = layoutNow.width
      d.layoutHeight = layoutNow.height
      /* Re-anchor the grab point to the card's CURRENT rect: a sync that landed between press
         and threshold (pending is not frozen) may have moved the map under the pointer. */
      const liveRect = d.headEl.getBoundingClientRect()
      d.offsetX = event.clientX - liveRect.left
      d.offsetY = event.clientY - liveRect.top
      createOverlay(d)
      try {
        viewportEl.setPointerCapture(d.pointerId)
      } catch {
        /* window pointer listeners still keep the drag alive */
      }
      setHoverKey(undefined)
      setSortDragSourceId(d.sourceId)
      d.clientX = event.clientX
      d.clientY = event.clientY
      updateOverlay(d)
      maybeAutoPan(d)
    }

    const onPointerDown = (event) => {
      if (event.button !== 0 || event.isPrimary === false) return
      if (sortDragRef.current !== null) return
      if (forkingRef.current) return
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('button, a, input, textarea, select, [contenteditable="true"]') !== null) return
      const headEl = target.closest('.dsh-ws-mindmap-head[data-sort-draggable]')
      if (headEl === null) return
      const sourceId = headEl.getAttribute('data-sort-session')
      if (sourceId === null || sourceId === '') return
      const docNow = docRef.current
      if (docNow === null || rootIdRef.current === null) return
      const topOrder = mindmapTopLevelOrder(docNow)
      if (topOrder.length < 2 || !topOrder.includes(sourceId)) return
      const rect = headEl.getBoundingClientRect()
      sortDragRef.current = {
        phase: 'pending',
        pointerId: event.pointerId,
        sourceId,
        startX: event.clientX,
        startY: event.clientY,
        clientX: event.clientX,
        clientY: event.clientY,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        headEl,
        ghost: null,
        chip: null,
        line: null,
        autoRaf: 0,
        over: false,
        targetIndex: undefined,
        newTopOrder: undefined,
        noop: true,
        topOrder: undefined,
        others: undefined,
        groupById: undefined,
        layoutWidth: undefined,
        layoutHeight: undefined,
      }
      lastSortDragEndRef.current = 0
    }

    const onPointerMove = (event) => {
      const d = sortDragRef.current
      if (d === null || d.pointerId !== event.pointerId) return
      d.clientX = event.clientX
      d.clientY = event.clientY
      if (d.phase === 'pending') {
        if (Math.hypot(event.clientX - d.startX, event.clientY - d.startY) < MINDMAP_SORT_THRESHOLD) return
        startDrag(event)
        if (sortDragRef.current !== d || d.phase !== 'dragging') return
      } else if (d.phase !== 'dragging') {
        return
      }
      updateOverlay(d)
      maybeAutoPan(d)
    }

    const onPointerUp = (event) => {
      const d = sortDragRef.current
      if (d === null || d.pointerId !== event.pointerId) return
      if (d.phase !== 'dragging') {
        sortDragRef.current = null
        return
      }
      d.clientX = event.clientX
      d.clientY = event.clientY
      updateOverlay(d)
      const topOrder = d.over === true && d.noop !== true && Array.isArray(d.newTopOrder)
        ? d.newTopOrder
        : null
      finishCleanup(d)
      lastSortDragEndRef.current = Date.now()
      if (topOrder === null) return
      if (forkingRef.current) return
      applySortOrder(topOrder)
    }

    const onPointerCancel = (event) => {
      const d = sortDragRef.current
      if (d === null || d.pointerId !== event.pointerId) return
      cancelSortDrag()
    }

    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || sortDragRef.current === null) return
      event.preventDefault()
      cancelSortDrag()
    }

    const onBlur = () => {
      if (sortDragRef.current !== null) cancelSortDrag()
    }

    /* A new gesture on ANY target means the post-drag click guard has done its job: clear it so
       a click on an unrelated card a moment after a drag is never swallowed. The click the
       browser synthesizes right after the drag has no intervening pointerdown and stays
       suppressed. */
    const onAnyPointerDown = () => { lastSortDragEndRef.current = 0 }

    viewportEl.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointerdown', onAnyPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', onBlur)
    return () => {
      viewportEl.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerdown', onAnyPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', onBlur)
      cancelSortDrag()
      sortDragCancelRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.status, clientToWorld, panBy, getView, showNoticeError, reanchorTo])

  /* Cards whose AI summary is being generated: union of the Host's background queue (per
     sync) and local manual regenerations. Keyed like the layout cards (`sessionId:seq`) for
     O(1) lookup. Must be declared BEFORE the phase early returns below: React requires a stable
     hook order across renders, and the error/loading/empty branches would otherwise skip this
     hook and re-add it on the next normal render (React error #310). */
  const summarizingKeys = useMemo(() => {
    const set = new Set()
    for (const item of summarizing) {
      if (item !== null && item !== undefined) set.add(`${String(item.sessionId)}:${Number(item.seq)}`)
    }
    for (const item of manualSummarizing) {
      if (item !== null && item !== undefined) set.add(`${String(item.sessionId)}:${Number(item.seq)}`)
    }
    return set
  }, [summarizing, manualSummarizing])

  /* AI summaries keyed `sessionId:seq`, read from the CURRENT doc: the layout nodes keep
     the turn objects of the doc snapshot they were built from, so a summary written after
     that snapshot would be invisible through entry.turn. The card receives its summary as a
     plain string prop instead — memo compares it by value, so only that card re-renders. */
  const summaryByKey = useMemo(() => {
    const map = new Map()
    for (const s of doc?.sessions ?? []) {
      if (s === null || s === undefined || typeof s.sessionId !== 'string') continue
      for (const turn of s.turns ?? []) {
        if (turn === null || turn === undefined || !Number.isSafeInteger(turn.seq)) continue
        if (typeof turn.summary === 'string' && turn.summary !== '') {
          map.set(mindmapDocKey(String(s.sessionId), Number(turn.seq)), turn.summary)
        }
      }
    }
    return map
  }, [doc])

  /* sessionId → last turn seq, precomputed so mindmapCardClickAction (called per card on
     every render) is O(1) instead of scanning all sessions. openCard reads it via a ref. */
  const lastTurnSeqBySession = useMemo(() => {
    const map = new Map()
    for (const s of doc?.sessions ?? []) {
      if (s === null || s === undefined || typeof s.sessionId !== 'string') continue
      const turns = s.turns ?? []
      map.set(String(s.sessionId), turns.length > 0 ? turns[turns.length - 1]?.seq : undefined)
    }
    return map
  }, [doc])
  const lastTurnSeqBySessionRef = useRef(lastTurnSeqBySession)
  lastTurnSeqBySessionRef.current = lastTurnSeqBySession

  /* Session-level AI summaries keyed by session id, read from the CURRENT doc
     (same staleness argument as summaryByKey: the layout's session objects are
     structure-memoized). Drives the head card's summary area + tooltip. */
  const sessionSummaryByKey = useMemo(() => {
    const map = new Map()
    for (const s of doc?.sessions ?? []) {
      if (s === null || s === undefined || typeof s.sessionId !== 'string') continue
      if (typeof s.summary === 'string' && s.summary !== '') map.set(String(s.sessionId), s.summary)
    }
    return map
  }, [doc])

  /* Sessions whose session summary is being generated: the Host-reported set
     plus the local synchronous request and the waiting flag. Drives the head
     card's summarizing status row. */
  const sessionSummarizingSet = useMemo(() => {
    const set = new Set()
    for (const id of sessionSummarizing) {
      if (id !== null && id !== undefined) set.add(String(id))
    }
    if (sessionSummaryBusyId !== null) set.add(String(sessionSummaryBusyId))
    if (sessionSummaryWaiting !== null) set.add(String(sessionSummaryWaiting.id))
    return set
  }, [sessionSummarizing, sessionSummaryBusyId, sessionSummaryWaiting])

  /* Sessions parked in the local FIFO queue (clicked while another summary was
     still running): their head card shows the queued status and disables its own
     summarize button, so one session is never enqueued twice. */
  const sessionSummaryQueuedSet = useMemo(() => {
    const set = new Set()
    for (const id of sessionSummaryQueue) {
      if (id !== null && id !== undefined) set.add(String(id))
    }
    return set
  }, [sessionSummaryQueue])

  /* Blank-area menu availability (drives the disabled state of the fold-all /
     unfold-all items): fold-all needs at least one peeked run; unfold-all needs
     at least one folded run. */
  const hasCollapsible = peekedRuns.size > 0
  const hasFolded = useMemo(() => {
    for (const s of doc?.sessions ?? []) {
      for (const t of s?.turns ?? []) {
        if (t !== null && t !== undefined && t.folded === true) return true
      }
    }
    return false
  }, [doc])

  if (phase.status === 'error') {
    /* A transient load failure (Host lock contention, network blip, 500)
       must not be a dead end: the retry re-runs the same load sequence. */
    return h('div', { className: 'dsh-ws-mindmap dsh-ws-mindmap-status' },
      h('div', { className: 'dsh-ws-mindmap-error' }, translate('mindmap.error', { message: phase.message ?? '' })),
      h('button', { className: 'dsh-ws-text-button dsh-ws-mindmap-retry', onClick: retryLoad, type: 'button' }, translate('mindmap.retry')))
  }
  if (phase.status === 'loading') {
    return h('div', { className: 'dsh-ws-mindmap dsh-ws-mindmap-status' },
      h('div', { className: 'dsh-ws-mindmap-loading' }, translate('mindmap.loading')),
      slowLoad ? h('div', { className: 'dsh-ws-mindmap-loading-hint' }, translate('mindmap.loadingSlow')) : null)
  }
  if (phase.status === 'empty' || layout.nodes.length === 0) {
    return h('div', { className: 'dsh-ws-mindmap dsh-ws-mindmap-status' },
      h('div', { className: 'dsh-ws-mindmap-empty' }, translate('mindmap.empty')))
  }

  /* The header shows the mind map's OWN title (doc.rootTitle), independent of
     the root session's title after a sidebar rename; the session title is only
     the fallback when the doc has none. */
  const rootTitle = doc?.rootTitle
    || (rootId !== null && rootId !== undefined ? (list.titles[rootId] ?? '') : '')
    || ''
  const { edges: edgeEdges, streamingEntries } = edgeView

  const nodeViews = layout.nodes.map((entry) => {
    const isStreaming = entry.streaming === true
    const title = list.titles[String(entry.sessionId)] || translate('mindmap.session.untitled')
    const isRunning = runningFamilyIds.includes(String(entry.sessionId))
    /* A completed card whose AI summary is in flight shows the generating
       status in its row instead of done. Streaming and empty cards never
       summarize (no completed turn to summarize). */
    const isSummarizing = !isStreaming && entry.empty !== true && entry.turn !== undefined && entry.turn !== null
      && summarizingKeys.has(mindmapDocKey(String(entry.sessionId), Number(entry.turn.seq)))
    /* The card's AI summary, read from the CURRENT doc (layout nodes keep the turn objects
       of the doc snapshot they were built from). A plain string prop: React.memo compares it
       by value, so a summary write re-renders only this card — never the whole canvas. */
    const summary = entry.kind === 'card' && entry.empty !== true && entry.turn !== undefined && entry.turn !== null
      ? summaryByKey.get(mindmapDocKey(String(entry.sessionId), Number(entry.turn.seq)))
      : undefined
    /* Ring: the streaming card and its parent node (card or head) both wear the pair's flowing
       gradient border. A node that is the parent of several streaming cards takes the first
       pair's palette. */
    let ringPalette = undefined
    if (isStreaming) {
      const info = streamingEntries.find(s => s.entry.key === entry.key)
      ringPalette = info?.palette
    } else {
      const info = streamingEntries.find(s => s.parentKey === entry.key)
      ringPalette = info?.palette
    }
    /* Single source of truth for what this node is / does: the same decision
       tree as openCard and the hover hint. The click action is computed once and
       drives both the hover hint and the capsule, so they can never drift. */
    const clickAction = mindmapCardClickAction(entry, doc, runningFamilyIds, lastTurnSeqBySession)
    const common = {
      key: entry.key,
      entry,
      isCurrent: entry.key === currentKey,
      isAncestor: trace.ancestorSet.has(entry.key),
      isHoverAncestor: hoverTrace.ancestorSet.has(entry.key),
      isHover: entry.key === hoverKey,
      hintAction: entry.key === hoverKey ? clickAction : undefined,
      /* End-of-branch: click jumps (switch) instead of forking — the capsule
         chip flips from the fork glyph to the terminal chip. */
      isEnd: clickAction === 'switch',
      ringPalette,
      onOpen: openCard,
      onHover: setHoverKeySafe,
    }
    /* Only the nodes of the branch being dragged receive this prop (not an explicit undefined
       for every other node), so React.memo keeps the rest of the canvas untouched. */
    if (dragSourceIds.has(String(entry.sessionId))) common.isDragSource = true
    if (entry.kind === 'root') {
      return h(MindMapRootNode, { ...common, onMenu: openCardMenu })
    }
    if (entry.kind === 'head') {
      const topLevel = !entry.session?.parentSessionId
      return h(MindMapSessionHead, {
        ...common,
        ...(topLevel ? { canSort: canSortTopSessions } : {}),
        title,
        isRunning,
        onMenu: openCardMenu,
        summary: sessionSummaryByKey.get(String(entry.sessionId)),
        isSummarizing: sessionSummarizingSet.has(String(entry.sessionId)),
        /* Parked behind another session's summary: shown as queued (never as
           "summarizing", which means the model call is already running). */
        isQueued: sessionSummaryQueuedSet.has(String(entry.sessionId)),
        /* Hover action row (bottom-left archive / bottom-right summarize). Both callbacks
           are STABLE (refs only) so the memo above still holds; the summarize button only
           renders while the AI-summary feature is on and is disabled with nothing to
           summarize or while one is in flight. */
        onArchive: requestArchiveBranch,
        onSummarize: requestSummarizeSession,
        summaryEnabled: settings.mindmapSummaryEnabled === true,
        canSummarize: settings.mindmapSummaryEnabled === true
          && lastTurnSeqBySession.get(String(entry.sessionId)) !== undefined,
      })
    }
    if (entry.folded === true) {
      /* A folded card: the run's first turn's AI summary (if any) or its
         question; the count badge comes from the layout node. */
      return h(MindMapFoldedCard, {
        ...common,
        title,
        summary: entry.turn !== undefined && entry.turn !== null
          ? summaryByKey.get(mindmapDocKey(String(entry.sessionId), Number(entry.turn.seq)))
          : undefined,
        onMenu: openCardMenu,
      })
    }
    return h(MindMapCard, {
      ...common,
      title,
      isStreaming,
      isSummarizing,
      summary,
      /* A peeked card (a folded-marked turn temporarily expanded) shows the
         folded status row instead of done. */
      peeked: entry.peeked === true,
      /* The streaming question is a plain string prop read from the CURRENT live state (the
         layout node's question is empty by design): memo compares it by value, so a question
         arriving mid-stream re-renders only this card. */
      streamingQuestion: isStreaming ? streamingQuestionByKey.get(String(entry.sessionId)) : undefined,
      /* Hover fold pills (STABLE callbacks): 折叠 this card; on a peeking card 取消折叠 this
         single card + 立刻折叠 the temporary run expansion back. Only real completed turns get
         one — the card itself decides, so the props are always passed. */
      onFoldPill: foldCardPill,
      onFoldNowPill: foldNowCardPill,
      onUnfoldCardPill: unfoldOneCardPill,
      /* Bottom-right 总结卡片 pill on ordinary completed cards (the same
         synchronous Host call as the menu's 重新生成摘要). STABLE callback, and
         the boolean only flips with the setting, so card memos survive. */
      onSummarizeCard: requestSummarizeCard,
      summaryEnabled: settings.mindmapSummaryEnabled === true,
      onMenu: openCardMenu,
    })
  })

  const noticeView = notice === null ? null : h('div', {
    className: notice.error ? 'dsh-ws-mindmap-notice dsh-ws-mindmap-notice-error' : 'dsh-ws-mindmap-notice',
    role: notice.error ? 'alert' : 'status',
  }, notice.text)
  const menuView = menu !== null ? createPortal(
    h('div', {
      className: 'dsh-ws-context-menu' + (menu.kind === 'root' ? ' dsh-ws-context-menu-wide' : ''),
      ref: menuRef,
      role: 'menu',
      style: {
        left: Math.max(4, Math.min(menu.x, window.innerWidth - CONTEXT_MENU_WIDTH - 4)),
        top: Math.max(4, Math.min(menu.y, window.innerHeight - 92)),
      },
    },
      menu.kind === 'card' ? h(Fragment, null,
        h('button', { className: 'dsh-ws-context-item', onClick: startRename, role: 'menuitem', title: translate('mindmap.menu.rename'), type: 'button' }, translate('mindmap.menu.rename')),
        /* Regenerate summary: only meaningful with the AI-summary feature on
           AND a real turn (empty placeholder cards have no question to
           summarize). A folded card spans a whole run — unfold it first. */
        settings.mindmapSummaryEnabled === true && menu.empty !== true && Number.isSafeInteger(menu.turnSeq) && menu.foldCount === undefined
          ? h('button', { className: 'dsh-ws-context-item', onClick: regenerateSummary, role: 'menuitem', title: translate('mindmap.menu.regenerateSummary'), type: 'button' }, translate('mindmap.menu.regenerateSummary'))
          : null,
        h('div', { className: 'dsh-ws-context-separator', role: 'separator' }),
        /* Fold checkbox: check = mark folded (persisted); uncheck = permanent
           unfold (whole run for a folded card, this card for a peeked one). */
        menu.empty !== true && Number.isSafeInteger(menu.turnSeq)
          ? h('button', {
            className: 'dsh-ws-context-item dsh-ws-context-item-check',
            onClick: toggleFoldFromMenu,
            role: 'menuitem',
            title: translate('mindmap.menu.fold'),
            type: 'button',
          },
            h('span', { className: 'dsh-ws-context-item-check-mark' }, menu.folded === true ? '✓' : null),
            h('span', { className: 'dsh-ws-context-item-text' }, translate('mindmap.menu.fold')))
          : null,
        /* Fold-now: only on a marked-folded card that is temporarily expanded
           (a folded card is already folded — nothing to fold back). */
        menu.folded === true && menu.foldCount === undefined
          ? h('button', { className: 'dsh-ws-context-item', onClick: foldNow, role: 'menuitem', title: translate('mindmap.menu.foldNow'), type: 'button' }, translate('mindmap.menu.foldNow'))
          : null,
        h('div', { className: 'dsh-ws-context-separator', role: 'separator' }),
        h('button', { className: 'dsh-ws-context-item dsh-ws-context-item-danger', onClick: startDelete, role: 'menuitem', title: translate('mindmap.menu.deleteCard'), type: 'button' }, translate('mindmap.menu.deleteCard')))
        : menu.kind === 'head' ? h(Fragment, null,
          h('button', { className: 'dsh-ws-context-item', onClick: startRename, role: 'menuitem', title: translate('mindmap.menu.rename'), type: 'button' }, translate('mindmap.menu.rename')),
          /* Summarize session: only with the AI-summary feature on AND a session with at
             least one turn to summarize (the same predicate — and the same O(1) precomputed
             table — the head card's hover button uses, so the two can never disagree). */
          settings.mindmapSummaryEnabled === true && lastTurnSeqBySession.get(String(menu.sessionId)) !== undefined
            ? h('button', { className: 'dsh-ws-context-item', onClick: startSummarizeSession, role: 'menuitem', title: translate('mindmap.menu.summarizeSession'), type: 'button' }, translate('mindmap.menu.summarizeSession'))
            : null,
          h('div', { className: 'dsh-ws-context-separator', role: 'separator' }),
          h('button', { className: 'dsh-ws-context-item dsh-ws-context-item-danger', onClick: startArchiveBranch, role: 'menuitem', title: translate('mindmap.menu.archiveBranch'), type: 'button' }, translate('mindmap.menu.archiveBranch')))
          : menu.kind === 'blank' ? h(Fragment, null,
            h('button', { className: 'dsh-ws-context-item', onClick: createSessionFromBlankMenu, role: 'menuitem', title: translate('mindmap.menu.createSession'), type: 'button' }, translate('mindmap.menu.createSession')),
            h('div', { className: 'dsh-ws-context-separator', role: 'separator' }),
            h('button', { className: 'dsh-ws-context-item', disabled: !hasCollapsible, onClick: foldAllCollapsible, role: 'menuitem', title: translate('mindmap.menu.foldAll'), type: 'button' }, translate('mindmap.menu.foldAll')),
            h('button', { className: 'dsh-ws-context-item', disabled: !hasFolded, onClick: unfoldAllFolded, role: 'menuitem', title: translate('mindmap.menu.unfoldAll'), type: 'button' }, translate('mindmap.menu.unfoldAll')))
          : h(Fragment, null,
            h('div', { className: 'dsh-ws-context-label' }, translate('mindmap.workspace.title')),
            (menu.workspaces ?? []).map((w) => {
              /* Same normalized comparison as selectWorkspace/mindmapWorkspaceIdForCwd:
                 trailing slashes, Windows case (drive letters) or mixed separators
                 would otherwise leave the current workspace unchecked. */
              const isCurrent = typeof w?.path === 'string' && w.path !== '' && menu.current !== ''
                && normalizeMindmapWorkspacePath(w.path) === normalizeMindmapWorkspacePath(menu.current)
              return h('button', {
                className: 'dsh-ws-context-item dsh-ws-context-item-check',
                key: w?.id ?? w?.path ?? 'ws',
                onClick: () => selectWorkspace(typeof w?.path === 'string' ? w.path : '', w?.title ?? w?.path ?? ''),
                role: 'menuitem',
                title: translate('mindmap.workspace.set', { name: w?.title ?? w?.path ?? '' }),
                type: 'button',
              },
                h('span', { className: 'dsh-ws-context-item-text' }, w?.title ?? w?.path ?? ''),
                isCurrent ? h('span', { className: 'dsh-ws-context-item-check-mark' }, '✓') : null)
            }),
            h('div', { className: 'dsh-ws-context-separator', role: 'separator' }),
            h('button', {
              className: 'dsh-ws-context-item' + (menu.current === '' ? ' dsh-ws-context-item-check' : ''),
              onClick: () => selectWorkspace('', ''),
              role: 'menuitem',
              title: translate('mindmap.workspace.none'),
              type: 'button',
            },
              h('span', { className: 'dsh-ws-context-item-text' }, translate('mindmap.workspace.none')),
              menu.current === '' ? h('span', { className: 'dsh-ws-context-item-check-mark' }, '✓') : null),
            h('div', { className: 'dsh-ws-context-separator', role: 'separator' }),
            h('button', { className: 'dsh-ws-context-item dsh-ws-context-item-danger', onClick: startArchiveAll, role: 'menuitem', title: translate('mindmap.menu.archiveAll'), type: 'button' }, translate('mindmap.menu.archiveAll')))),
    document.body,
  ) : null

  return h(Fragment, null,
    h('div', { className: 'dsh-ws-mindmap', 'data-conversation-composer-overlay': '' },
      h(MindMapToolbar, { settings, restoreView, addRootSession, startArchiveAll, startRegenerateAll, startRegenerateAllSessions }),
      h('div', { className: 'dsh-ws-mindmap-bar' },
        translate('mindmap.rootLabel'),
        h('span', { className: 'dsh-ws-mindmap-bar-title' }, rootTitle)),
      /* Transient messages are an OVERLAY, never flex rows: as in-flow siblings
         above the viewport they pushed the whole canvas down by their own height
         (notice ~31px + 10px margin) for the three seconds they lived and let it
         snap back when they expired — so a click aimed at a card pill landed on
         whatever had moved into that spot instead. The wrapper also carries
         pointer-events:none, so a notice can never eat a click. */
      noticeView === null && forkError === null
        ? null
        : h('div', { className: 'dsh-ws-mindmap-toasts' },
          noticeView,
          forkError !== null ? h('div', { className: 'dsh-ws-mindmap-fork-error' }, translate('mindmap.forkFailed', { message: forkError })) : null),
      h('div', { className: 'dsh-ws-mindmap-viewport', 'data-dragging': dragging ? '' : undefined, onContextMenu: openBlankMenu, onPointerCancel: endPan, onPointerDown: startPan, onPointerMove: movePan, onPointerUp: endPan, ref: viewportRef },
        h('div', { className: 'dsh-ws-mindmap-canvas', ref: canvasRef, style: { height: layout.height, width: layout.width } },
          h('svg', { className: 'dsh-ws-mindmap-edges', width: layout.width, height: layout.height },
            h('defs', null,
              streamingEntries.map((item) => item.bbox === undefined
                ? null
                : h('linearGradient', {
                  gradientUnits: 'userSpaceOnUse',
                  id: item.gradId,
                  key: item.gradId,
                  x1: item.bbox.x1,
                  x2: item.bbox.x2,
                  y1: item.bbox.y1,
                  y2: item.bbox.y2,
                },
                  item.palette.map((color, i) => h('stop', {
                    key: i,
                    offset: `${i * 50}%`,
                    stopColor: color,
                  }))))),
            edgeEdges.map((edge, index) => {
              const flow = edge.flow
              if (flow === undefined) {
                return h('path', {
                  className: 'dsh-ws-mindmap-edge'
                    + (edge.mount === true ? ' dsh-ws-mindmap-edge-mount' : '')
                    + (trace.activeEdgeKeys.has(`${edge.from}\u0000${edge.to}`) ? ' dsh-ws-mindmap-edge-active' : '')
                    + (hoverTrace.activeEdgeKeys.has(`${edge.from}\u0000${edge.to}`) ? ' dsh-ws-mindmap-edge-hover-active' : ''),
                  d: edge.d,
                  key: index,
                })
              }
              /* A flowing pair edge renders as a solid underlay (palette c1 — the
                 connection stays colored even if the gradient reference can't resolve)
                 plus the animated gradient dashes on top. Both strokes are inline styles,
                 beating every CSS stroke rule (never falling back to gray). Selection/hover
                 trace classes are never added here, so the edge is immune to both — the
                 flowing look is the stronger signal on the pair. */
              return h(Fragment, { key: index },
                h('path', {
                  className: 'dsh-ws-mindmap-edge dsh-ws-mindmap-edge-flow-under',
                  d: edge.d,
                  style: { stroke: flow.palette[0] },
                }),
                h('path', {
                  className: 'dsh-ws-mindmap-edge dsh-ws-mindmap-edge-flow',
                  d: edge.d,
                  style: { stroke: `url(#${flow.gradId})` },
                }))
            })),
          nodeViews,
          /* Amber dashed outline per temporarily-expanded (peeked) run —
             pointer-events: none, so they never block card clicks. */
          (layout.peekBoxes ?? []).map((box, index) => h('div', {
            className: 'dsh-ws-mindmap-peek-box',
            key: index,
            style: { left: box.x, top: box.y, width: box.w, height: box.h },
          }))))),
    menuView,
    h(MindMapDialogs, {
      renameTarget, renameBusy, renameError,
      onRenameCancel: closeRename, onRenameConfirm: confirmRename,
      onRenameDraft: value => { setRenameError(null); setRenameTarget(t => t === null ? t : { ...t, title: value }) },
      archiveTarget, archiveBusy, archiveError, archiveConfirmText,
      onArchiveCancel: closeArchive, onArchiveConfirm: confirmArchive,
      onArchiveConfirmDraft: setArchiveConfirmText,
      deleteTarget, deleteBusy, deleteError, onDeleteCancel: closeDelete, onDeleteConfirm: confirmDelete,
      archiveBranchTarget, archiveBranchBusy, archiveBranchError,
      onArchiveBranchCancel: closeArchiveBranch, onArchiveBranchConfirm: confirmArchiveBranch,
      regenerateAllTarget, regenerateAllBusy, regenerateAllError,
      onRegenerateAllCancel: closeRegenerateAll, onRegenerateAllConfirm: confirmRegenerateAll,
    }),
  )

}
