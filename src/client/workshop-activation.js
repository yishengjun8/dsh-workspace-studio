/* Per-session, explicit exposure of workshop capabilities to the chat model.
 * The Host owns the durable truth; this hook only reads and toggles that record for the
 * current session. It never constructs prompt text or registers client-side tools. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { setWorkshopActivationRequest, workshopActivationRequest } from './api.js'

const IDLE = Object.freeze({
  phase: 'loading',
  enabled: false,
  effective: false,
  available: false,
  busy: false,
  error: null,
})

/**
 * @param sessionId - the chat session whose model may see the capability (never a preview id).
 * @param capability - 'comfyui' or 'music'.
 */
export function useWorkshopActivation(sessionId, capability) {
  const id = typeof sessionId === 'string' ? sessionId : ''
  const current = useRef(id)
  const [state, setState] = useState(IDLE)

  useEffect(() => {
    current.current = id
    if (id === '') {
      setState({ ...IDLE, phase: 'idle' })
      return undefined
    }
    let live = true
    setState({ ...IDLE, phase: 'loading' })
    workshopActivationRequest(id).then((data) => {
      if (!live || current.current !== id) return
      setState({
        phase: 'ready',
        enabled: data.capabilities[capability] === true,
        effective: data.effective[capability] === true,
        available: data.available[capability] === true,
        busy: false,
        error: null,
      })
    }, (cause) => {
      if (!live || current.current !== id) return
      setState({
        ...IDLE,
        phase: 'error',
        error: cause instanceof Error ? cause.message : String(cause),
      })
    })
    return () => { live = false }
  }, [id, capability])

  const toggle = useCallback(async () => {
    if (id === '' || state.phase !== 'ready' || state.busy || !state.available) return
    setState(previous => ({ ...previous, busy: true, error: null }))
    try {
      const data = await setWorkshopActivationRequest(id, capability, !state.enabled)
      if (current.current !== id) return
      setState({
        phase: 'ready',
        enabled: data.capabilities[capability] === true,
        effective: data.effective[capability] === true,
        available: data.available[capability] === true,
        busy: false,
        error: null,
      })
    } catch (cause) {
      if (current.current !== id) return
      setState(previous => ({
        ...previous,
        busy: false,
        error: cause instanceof Error ? cause.message : String(cause),
      }))
    }
  }, [capability, id, state.available, state.busy, state.enabled, state.phase])

  return { ...state, toggle }
}
