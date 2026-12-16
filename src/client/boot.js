/* Boot half of the workspace layout.
 *
 * This module is a deliberate dependency island: it must never import a module that a
 * dynamically loaded studio chunk imports. Code splitting would otherwise place that
 * shared module in a package chunk the entry has to load synchronously, delaying the
 * `layout` service again. The build gate rejects an entry that synchronously requires
 * a package-local chunk.
 *
 * The layout service, the panel-info hook and the root slot are published here before
 * any studio chunk is requested. The studio chunk owns every feature and its styles.
 */
import { createElement as h, useEffect, useSyncExternalStore } from 'react'
import { defineStore } from '@deepseek-ai/dsh-client-store'

const BOOT_PACKAGE_ID = '@yishengjun8/dsh-workspace-studio'
const BOOT_SIDEBAR_WIDTH = 320

/* Minimal layout state available before the studio chunk loads. The authoritative
   persisted values are applied by the studio after its sanitize gate; a layout action
   invoked in between marks the state touched so that hydration never overwrites it. */
const layoutStore = defineStore({
  init: () => ({
    sidebar: BOOT_SIDEBAR_WIDTH,
    detailsOpen: false,
    view: 'sessions',
    panelInfo: { activePanelId: null },
    sidebarTouched: false,
  }),
  actions: {
    setSidebar: (draft, width, max = 2000) => {
      draft.sidebarTouched = true
      const next = Number(width)
      if (!Number.isFinite(next)) return
      if (next === 0) {
        draft.sidebar = 0
        return
      }
      const ceiling = Number.isFinite(Number(max)) ? Math.max(200, Number(max)) : 2000
      draft.sidebar = Math.min(ceiling, Math.max(200, Math.round(next)))
    },
    toggleSidebar: (draft) => {
      draft.sidebarTouched = true
      draft.sidebar = draft.sidebar === 0 ? BOOT_SIDEBAR_WIDTH : 0
    },
    openDetails: (draft) => { draft.detailsOpen = true },
    closeDetails: (draft) => { draft.detailsOpen = false },
    setView: (draft, view) => { draft.view = view === 'files' ? 'files' : 'sessions' },
    selectPanel: (draft, panelId) => {
      draft.panelInfo = { activePanelId: panelId === null || panelId === undefined ? null : String(panelId) }
    },
    hydrateLayout: (draft, sidebar) => {
      if (draft.sidebarTouched) return
      const next = Number(sidebar)
      if (Number.isFinite(next) && next >= 0) draft.sidebar = Math.round(next)
    },
  },
})

/* The harness ILayout face this root keeps across both the loading shell and the studio
   frame. The right-panel verbs stay no-ops because this layout has no rightbar track. */
class BootLayoutController {
  constructor(panelInfo, actions) {
    this.panelInfo = panelInfo
    this.actions = actions
  }

  requireActions() {
    if (!this.actions) throw new Error('workspace-studio: root store actions are not attached')
    return this.actions
  }

  toggleSidebar() { this.requireActions().toggleSidebar() }
  openDetails() { this.requireActions().openDetails() }
  closeDetails() { this.requireActions().closeDetails() }
  selectPanel(panelId) { this.requireActions().selectPanel(panelId) }
  beginNavigation() { return new AbortController().signal }
  openRightbar() {}
  closeRightbar() {}
}

const BOOT_CSS = `
.dsh-ws-boot{display:flex;align-items:center;justify-content:center;width:100%;height:100vh;background:var(--dsw-alias-bg-primary,#15171c);color:var(--dsw-alias-label-primary,#e5e7eb);font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
.dsh-ws-boot-inner{display:flex;flex-direction:column;align-items:center;gap:14px;padding:24px;text-align:center}
.dsh-ws-boot-spinner{width:26px;height:26px;border:2px solid color-mix(in srgb,currentColor 20%,transparent);border-top-color:currentColor;border-radius:50%;animation:dsh-ws-boot-spin .8s linear infinite}
@keyframes dsh-ws-boot-spin{to{transform:rotate(360deg)}}
.dsh-ws-boot-fallback{display:flex;width:100%;height:100vh;min-width:0;background:var(--dsw-alias-bg-primary,#15171c);color:var(--dsw-alias-label-primary,#e5e7eb)}
.dsh-ws-boot-sidebar{flex:0 0 320px;min-width:0;height:100%;overflow:auto;border-right:1px solid color-mix(in srgb,currentColor 16%,transparent)}
.dsh-ws-boot-main{display:flex;flex-direction:column;flex:1;min-width:0;height:100%}
.dsh-ws-boot-banner{display:flex;align-items:flex-start;gap:12px;padding:10px 14px;border-bottom:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-danger-primary,#b42318) 16%,var(--dsw-alias-bg-primary,#15171c))}
.dsh-ws-boot-banner-text{flex:1;min-width:0}
.dsh-ws-boot-banner-title{font-size:13px;font-weight:600}
.dsh-ws-boot-banner-detail{margin-top:2px;font-size:12px;opacity:.8;word-break:break-word}
.dsh-ws-boot-banner-actions{display:flex;gap:8px;flex-shrink:0}
.dsh-ws-boot-button{padding:4px 10px;border:1px solid color-mix(in srgb,currentColor 28%,transparent);border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer}
.dsh-ws-boot-button:hover{background:color-mix(in srgb,currentColor 10%,transparent)}
.dsh-ws-boot-chat{flex:1;min-height:0;overflow:hidden}
`

function bootMessages() {
  let language = ''
  try {
    language = typeof document === 'undefined'
      ? ''
      : (document.documentElement.lang || globalThis.navigator?.language || '')
  } catch { /* an unusual embedding without navigator */ }
  const zh = String(language).toLowerCase().startsWith('zh')
  return zh
    ? {
        loading: '正在加载工作区界面…',
        failedTitle: '工作区界面加载失败',
        failedBody: '布局已经就绪，但界面资源未能加载。你可以重试或刷新页面；聊天与侧栏仍可使用。',
        retry: '重试',
        reload: '刷新页面',
      }
    : {
        loading: 'Loading workspace interface…',
        failedTitle: 'Workspace interface failed to load',
        failedBody: 'The layout is ready, but the interface bundle could not load. Retry or reload the page; chat and the sidebar remain available.',
        retry: 'Retry',
        reload: 'Reload',
      }
}

/* Load and mount the studio chunk as one child fiber. A failed activation is disposed as
   a unit, so a retry starts from a clean set of slot registrations and effects. */
function createStudioLoader(ctx, shared, isAlive) {
  let snapshot = { status: 'idle', studio: null, error: null }
  const listeners = new Set()
  let childFiber = null
  let disposeChild = null
  let generation = 0

  const publish = (next) => {
    snapshot = { ...snapshot, ...next }
    for (const listener of [...listeners]) listener()
  }

  const teardownChild = async () => {
    const fiber = childFiber
    childFiber = null
    const rejectReady = disposeChild
    disposeChild = null
    if (rejectReady) rejectReady(new Error('workspace-studio: studio load superseded'))
    if (fiber) {
      try { await Promise.resolve(fiber.dispose()) } catch { /* disposal failures must not wedge a retry */ }
    }
  }

  const start = async (token) => {
    try {
      const module = await import('./chunks/studio.js')
      if (!isAlive() || token !== generation) return
      let resolveReady
      let rejectReady
      const ready = new Promise((resolve, reject) => {
        resolveReady = resolve
        rejectReady = reject
      })
      disposeChild = rejectReady
      const plugin = {
        inject: ['slots', 'theme', 'sessions', 'workspaces'],
        apply(scope) {
          try {
            const studio = module.createStudio(scope, shared)
            resolveReady(studio)
          } catch (error) {
            rejectReady(error)
            throw error
          }
        },
      }
      const fiber = ctx.plugin(plugin)
      childFiber = fiber
      const studio = await ready
      if (!isAlive() || token !== generation) return
      disposeChild = null
      publish({ status: 'ready', studio, error: null })
    } catch (error) {
      if (!isAlive() || token !== generation) return
      await teardownChild()
      if (!isAlive() || token !== generation) return
      publish({
        status: 'error',
        studio: null,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const load = () => {
    if (!isAlive() || snapshot.status === 'loading' || snapshot.status === 'ready') return
    const token = ++generation
    publish({ status: 'loading', error: null })
    void start(token)
  }

  const retry = () => {
    if (!isAlive() || snapshot.status === 'loading') return
    const token = ++generation
    publish({ status: 'loading', studio: null, error: null })
    void (async () => {
      await teardownChild()
      if (isAlive() && token === generation) await start(token)
    })()
  }

  const dispose = () => {
    generation += 1
    void teardownChild()
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    load,
    retry,
    dispose,
  }
}

function fallbackShell(props, messages, error, actions) {
  const state = props.useStore(value => value)
  const width = state.sidebar > 0 ? state.sidebar : BOOT_SIDEBAR_WIDTH
  const entryKey = state.panelInfo.activePanelId ?? 'conversation'
  return h('div', { className: 'dsh-ws-boot-fallback' },
    h('aside', { className: 'dsh-ws-boot-sidebar', style: { flexBasis: `${width}px` } },
      props.renderSlot('sidebar', { collapsed: false, width })),
    h('div', { className: 'dsh-ws-boot-main' },
      h('div', { className: 'dsh-ws-boot-banner', role: 'alert' },
        h('div', { className: 'dsh-ws-boot-banner-text' },
          h('div', { className: 'dsh-ws-boot-banner-title' }, messages.failedTitle),
          h('div', { className: 'dsh-ws-boot-banner-detail' }, messages.failedBody),
          error ? h('div', { className: 'dsh-ws-boot-banner-detail' }, error) : null),
        h('div', { className: 'dsh-ws-boot-banner-actions' },
          h('button', { className: 'dsh-ws-boot-button', type: 'button', onClick: actions.retry }, messages.retry),
          h('button', {
            className: 'dsh-ws-boot-button',
            type: 'button',
            onClick: () => { if (typeof location !== 'undefined') location.reload() },
          }, messages.reload))),
      h('div', { className: 'dsh-ws-boot-chat' }, props.renderSlot('main', {}, { entryKey }))),
    props.renderSlot('shell.overlay', {}))
}

function createGate(loader) {
  return function StudioGate(props) {
    const state = useSyncExternalStore(loader.subscribe, loader.getSnapshot, loader.getSnapshot)
    useEffect(() => { loader.load() }, [])
    const messages = bootMessages()
    if (state.status === 'ready' && state.studio !== null) {
      return h(state.studio.AppFrame, { ...props, ...state.studio.props })
    }
    if (state.status === 'error') {
      return fallbackShell(props, messages, state.error, { retry: loader.retry })
    }
    return h('div', { className: 'dsh-ws-boot', role: 'status', 'aria-live': 'polite' },
      h('div', { className: 'dsh-ws-boot-inner' },
        h('div', { className: 'dsh-ws-boot-spinner', 'aria-hidden': 'true' }),
        h('div', null, messages.loading)))
  }
}

/** Publish layout + root synchronously, then let the gate request the studio chunk. */
export function bootStudio(ctx) {
  let alive = true
  const layoutHandle = layoutStore
  const layoutInstance = layoutHandle.create()
  const layoutActions = layoutInstance.actions
  const store = { ...layoutHandle, create: () => layoutInstance }
  const panelInfo = {
    getSnapshot: () => layoutInstance.getSnapshot().panelInfo,
    subscribe: listener => layoutInstance.subscribe(listener),
  }
  const layout = new BootLayoutController(panelInfo, layoutActions)
  const shared = {
    layout,
    hydrateLayout(sidebar) {
      if (
        !alive
        || typeof sidebar !== 'number'
        || !Number.isFinite(sidebar)
        || sidebar < 0
        || sidebar > 4096
      ) return
      layoutActions.hydrateLayout(Math.round(sidebar))
    },
  }
  const loader = createStudioLoader(ctx, shared, () => alive)
  const StudioGate = createGate(loader)

  ctx.effect(() => {
    if (typeof document === 'undefined') return undefined
    for (const stale of document.querySelectorAll(`style[data-plugin-css="${BOOT_PACKAGE_ID}/boot"]`)) stale.remove()
    const tag = document.createElement('style')
    tag.dataset.plugin = BOOT_PACKAGE_ID
    tag.dataset.pluginCss = `${BOOT_PACKAGE_ID}/boot`
    tag.textContent = BOOT_CSS
    document.head.append(tag)
    return () => tag.remove()
  }, 'workspace-studio: boot styles')

  ctx.effect(() => {
    const disposeService = ctx.reflect.provide('layout', layout)
    const disposePanelInfo = ctx.slots.provideRoot({ hooks: { panelInfo } })
    const disposeRegistration = ctx.slots.register({
      name: 'root',
      children: {
        sidebar: { kind: 'single', scope: 'root' },
        main: { kind: 'keyed', scope: 'root' },
        details: { kind: 'single', scope: 'session' },
        'shell.overlay': { kind: 'list', scope: 'root' },
      },
      store,
    }, StudioGate)
    return () => {
      disposeRegistration()
      disposePanelInfo()
      void disposeService()
    }
  }, 'workspace-studio: boot layout service and root slot')

  ctx.effect(() => () => {
    alive = false
    loader.dispose()
  }, 'workspace-studio: studio loader')
}
