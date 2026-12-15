/**
 * DOM applier for resolved theme snapshots. The plugin replaces ui-layout, so it carries the
 * ui-layout presenter's responsibilities: palette, color scheme, theme source, font variables,
 * token overrides, and the theme-color metadata.
 */
const DARK_ATTRIBUTE = 'data-ds-dark-theme'
const THEME_SOURCE_ATTRIBUTE = 'data-ds-theme-source'
const FONT_SIZE_VARIABLES = {
  text: '--dsh-content-font-size',
  code: '--dsh-code-font-size',
  terminal: '--dsh-terminal-font-size',
}
const FONT_FAMILY_VARIABLES = {
  text: '--dsh-font-family-text',
  code: '--dsh-font-family-code',
  terminal: '--dsh-font-family-terminal',
}

export class ThemePresenter {
  constructor() {
    this.appliedTokens = []
    this.themeColorMeta = document.createElement('meta')
    this.themeColorMeta.name = 'theme-color'
    this.styleObserver = undefined
  }

  /** Observe stylesheet installation and replacement after theme initialization. */
  start() {
    if (this.styleObserver !== undefined || typeof MutationObserver === 'undefined') return
    this.styleObserver = new MutationObserver((changes) => {
      const isStyle = node => node.nodeName === 'STYLE'
      if (changes.some(change => isStyle(change.target) || change.target.parentNode?.nodeName === 'STYLE'
        || [...change.addedNodes, ...change.removedNodes].some(isStyle))) this.refreshThemeColor()
    })
    this.styleObserver.observe(document.head, { childList: true, subtree: true, characterData: true })
  }

  /** Project one resolved snapshot onto the document. */
  apply(snapshot) {
    const active = snapshot?.active
    if (active === null || active === undefined) {
      /* No active theme: clear the previous tokens so the page falls back to the shell defaults. */
      this.clear()
      return
    }
    const scheme = active.colorScheme
    document.documentElement.style.colorScheme = scheme
    document.documentElement.setAttribute(THEME_SOURCE_ATTRIBUTE,
      snapshot.preference === 'system' ? 'system' : scheme)
    const body = document.body
    scheme === 'dark' ? body.setAttribute(DARK_ATTRIBUTE, '') : body.removeAttribute(DARK_ATTRIBUTE)
    for (const [role, name] of Object.entries(FONT_SIZE_VARIABLES)) {
      body.style.setProperty(name, `${snapshot.fontSizes[role]}px`)
    }
    for (const [role, name] of Object.entries(FONT_FAMILY_VARIABLES)) {
      const list = snapshot.fontFamilies[role]
      if (list === '') body.style.removeProperty(name)
      else body.style.setProperty(name, list)
    }
    for (const token of this.appliedTokens) body.style.removeProperty(token)
    this.appliedTokens = []
    for (const [token, value] of Object.entries(active.tokens ?? {})) {
      body.style.setProperty(token, value)
      this.appliedTokens.push(token)
    }
    this.refreshThemeColor()
  }

  refreshThemeColor() {
    this.themeColorMeta.content = getComputedStyle(document.body).backgroundColor
    if (!this.themeColorMeta.isConnected) document.head.append(this.themeColorMeta)
  }

  /** Retract everything this presenter wrote. */
  clear() {
    document.documentElement.style.removeProperty('color-scheme')
    document.documentElement.removeAttribute(THEME_SOURCE_ATTRIBUTE)
    const body = document.body
    body.removeAttribute(DARK_ATTRIBUTE)
    for (const name of Object.values(FONT_SIZE_VARIABLES)) body.style.removeProperty(name)
    for (const name of Object.values(FONT_FAMILY_VARIABLES)) body.style.removeProperty(name)
    for (const token of this.appliedTokens) body.style.removeProperty(token)
    this.appliedTokens = []
  }

  dispose() {
    this.styleObserver?.disconnect()
    this.styleObserver = undefined
    this.clear()
    this.themeColorMeta.remove()
  }
}
