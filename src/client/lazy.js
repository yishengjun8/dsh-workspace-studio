/* On-demand feature views for the studio frame.
 *
 * The helper keeps the successful module only. A failed dynamic import is never cached:
 * the pane shows a local retry button and the next attempt requests the chunk again.
 * Unlike React.lazy, a rejection does not stay rejected for the rest of the page life.
 */
import { createElement as h, useEffect, useState } from 'react'
import { translate } from './locale/index.js'

/**
 * Wrap one named export of a dynamically imported module in a component that loads on
 * first render and keeps its failure local to the pane it occupies.
 * @param load - dynamic import of the chunk.
 * @param exportName - named component export of that module.
 * @returns a React component forwarding every prop unchanged.
 */
export function lazyComponent(load, exportName) {
  let cached = null
  let pending = null
  const resolve = () => {
    if (cached !== null) return Promise.resolve(cached)
    if (pending === null) {
      pending = load().then((module) => {
        const component = module[exportName]
        if (component === undefined || component === null) {
          throw new Error(`workspace-studio: lazy chunk has no export "${exportName}"`)
        }
        cached = component
        pending = null
        return component
      }, (error) => {
        pending = null
        throw error
      })
    }
    return pending
  }

  return function LazyStudioChunk(props) {
    const [state, setState] = useState(() => cached !== null
      ? { status: 'ready', component: cached }
      : { status: 'loading', component: null })
    const [attempt, setAttempt] = useState(0)
    useEffect(() => {
      if (cached !== null) {
        setState({ status: 'ready', component: cached })
        return undefined
      }
      let alive = true
      resolve().then(
        (component) => { if (alive) setState({ status: 'ready', component }) },
        (error) => {
          if (alive) {
            setState({
              status: 'error',
              component: null,
              message: error instanceof Error ? error.message : String(error),
            })
          }
        },
      )
      return () => { alive = false }
    }, [attempt])

    if (state.status === 'ready' && state.component !== null) {
      return h(state.component, props)
    }
    if (state.status === 'error') {
      return h('div', { className: 'dsh-ws-lazy-state', role: 'alert' },
        h('div', { className: 'dsh-ws-lazy-title' }, translate('lazy.failed')),
        h('div', { className: 'dsh-ws-lazy-detail' }, state.message),
        h('button', {
          type: 'button',
          className: 'dsh-ws-lazy-retry',
          onClick: () => {
            setState({ status: 'loading', component: null })
            setAttempt(value => value + 1)
          },
        }, translate('lazy.retry')))
    }
    return h('div', { className: 'dsh-ws-lazy-state', role: 'status', 'aria-live': 'polite' },
      h('span', { className: 'dsh-ws-lazy-spinner', 'aria-hidden': 'true' }),
      h('span', null, translate('lazy.loading')))
  }
}
