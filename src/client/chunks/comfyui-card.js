/* Named facade for the lightweight ComfyUI tool-card chunk (no panel/dialog code). */
import { createElement as h } from 'react'
import { useLocaleText } from '../locale/index.js'
import { translateComfy } from '../components/comfyui/i18n.js'
import { ComfyUICard } from '../components/comfyui/card.js'
import { injectStyles } from '../components/comfyui/styles.js'

injectStyles()

export function ComfyUIToolCard(props) {
  useLocaleText()
  return h(ComfyUICard, { ...props, t: translateComfy })
}
