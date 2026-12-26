/* Named facade for the ComfyUI-workshop chunk. Heavy panel code and its stylesheet stay out
   of the boot entry and the always-loaded explorer chunk. */
import { createElement as h } from 'react'
import { useLocaleText } from '../locale/index.js'
import { translateComfy } from '../components/comfyui/i18n.js'
import { ComfyUIWorkshop } from '../components/comfyui/panel.js'
import { injectStyles } from '../components/comfyui/styles.js'

injectStyles()

export function ComfyUIDock({ active, chatSessionId }) {
  useLocaleText()
  return h(ComfyUIWorkshop, { active, chatSessionId, t: translateComfy })
}
