import { translate } from '../../locale/index.js'

/** Translate one ComfyUI string from the workspace-studio dictionaries. The old panel's
 * keys were merged with the `comfyui.` prefix, so its call sites keep their short names. */
export function translateComfy(key, params) {
  const full = `comfyui.${key}`
  const value = translate(full, params)
  return value === full ? key : value
}
