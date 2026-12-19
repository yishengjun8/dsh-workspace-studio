/**
 * The ComfyUI settings card in workspace-studio's settings page. It reads and writes the
 * Host-side override store (never localStorage): the same saved configuration applies to the
 * Web page and the Desktop shell. The API key itself is never returned or displayed.
 */
import { createElement as h, useEffect, useState } from 'react'
import { comfyRequest } from '../../api.js'
import { useLocaleText } from '../../locale/index.js'
import { Card, Row } from '../settings-rows.js'
import { translateComfy } from './i18n.js'

function FieldRow({ label, hint, control }) {
  return h(Row, { label, note: hint, control })
}

function applyFormFromConfig(setForm, config) {
  setForm({
    baseUrl: typeof config.baseUrl === 'string' ? config.baseUrl : '',
    apiKeyEnv: typeof config.apiKeyEnv === 'string' ? config.apiKeyEnv : '',
    mediaHost: typeof config.mediaHost === 'string' ? config.mediaHost : '',
    comfyuiDirs: Array.isArray(config.comfyuiDirs) ? config.comfyuiDirs.join('\n') : '',
    skillsDir: typeof config.skillsDir === 'string' ? config.skillsDir : '',
  })
}

export function ComfyUISettingsCard() {
  useLocaleText()
  const t = translateComfy
  const [config, setConfig] = useState(null)
  const [form, setForm] = useState({ baseUrl: '', apiKeyEnv: '', mediaHost: '', comfyuiDirs: '', skillsDir: '' })
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [status, setStatus] = useState(null)

  useEffect(() => {
    let live = true
    comfyRequest('/comfyui/config', { method: 'GET' }).then((payload) => {
      if (!live) return
      setConfig(payload)
      applyFormFromConfig(setForm, payload)
    }, (error) => {
      if (live) setStatus({ tone: 'error', text: error instanceof Error ? error.message : String(error) })
    })
    return () => { live = false }
  }, [])

  const edit = (key, value) => {
    setForm(current => ({ ...current, [key]: value }))
    setStatus(null)
  }

  const save = async () => {
    if (busy) return
    setBusy(true)
    setStatus(null)
    try {
      const patch = {
        baseUrl: form.baseUrl.trim(),
        apiKeyEnv: form.apiKeyEnv.trim(),
        mediaHost: form.mediaHost.trim(),
        comfyuiDirs: form.comfyuiDirs.split(/\r?\n/u).map(entry => entry.trim()).filter(Boolean),
        skillsDir: form.skillsDir.trim(),
      }
      const payload = await comfyRequest('/comfyui/config', { method: 'POST', body: { patch } })
      if (payload?.ok !== true) throw new Error(payload?.error ?? 'save failed')
      const next = payload.config ?? { ...config, ...patch, hasApiKey: config?.hasApiKey === true }
      setConfig(next)
      applyFormFromConfig(setForm, next)
      setStatus({ tone: 'ok', text: t('saved') })
    } catch (error) {
      setStatus({ tone: 'error', text: `${t('saveFailed')}: ${error instanceof Error ? error.message : String(error)}` })
    } finally {
      setBusy(false)
    }
  }

  const test = async () => {
    if (testing) return
    setTesting(true)
    setStatus(null)
    try {
      const payload = await comfyRequest('/comfyui/test', { method: 'POST', body: {} })
      setStatus(payload?.ok === true
        ? { tone: 'ok', text: t('testOk', { version: payload.version ?? 'unknown', ms: payload.latencyMs ?? 0 }) }
        : { tone: 'error', text: t('testFail', { message: payload?.error ?? 'unknown error' }) })
    } catch (error) {
      setStatus({ tone: 'error', text: t('testFail', { message: error instanceof Error ? error.message : String(error) }) })
    } finally {
      setTesting(false)
    }
  }

  if (config === null) {
    return h(Card, { id: 'comfyui', title: t('settingsTitle'), notes: [t('settingsDesc'), t('settingsNote')] },
      h(Row, { label: t('settingsTitle'), control: h('span', null, status?.text ?? '…') }))
  }

  const keyState = config.hasApiKey === true ? t('hasApiKey') : t('noApiKey')
  return h(Card, {
    id: 'comfyui',
    title: t('settingsTitle'),
    meta: status === null ? undefined : status.text,
    notes: [t('settingsDesc'), t('settingsNote')],
  },
  h(FieldRow, {
    label: t('baseUrl'),
    hint: t('baseUrlHint'),
    control: h('input', {
      'aria-label': t('baseUrl'),
      className: 'dsh-ws-dialog-input dsh-ws-settings-text',
      onChange: event => edit('baseUrl', event.target.value),
      placeholder: 'http://…',
      spellCheck: false,
      type: 'url',
      value: form.baseUrl,
    }),
  }),
  h(FieldRow, {
    label: t('apiKeyEnv'),
    hint: `${t('apiKeyEnvHint')} · ${keyState}`,
    control: h('input', {
      'aria-label': t('apiKeyEnv'),
      className: 'dsh-ws-dialog-input dsh-ws-settings-text',
      onChange: event => edit('apiKeyEnv', event.target.value),
      spellCheck: false,
      type: 'text',
      value: form.apiKeyEnv,
    }),
  }),
  h(FieldRow, {
    label: t('mediaHost'),
    hint: t('mediaHostHint'),
    control: h('input', {
      'aria-label': t('mediaHost'),
      className: 'dsh-ws-dialog-input dsh-ws-settings-text',
      onChange: event => edit('mediaHost', event.target.value),
      placeholder: 'http://…',
      spellCheck: false,
      type: 'url',
      value: form.mediaHost,
    }),
  }),
  h(FieldRow, {
    label: t('comfyuiDirs'),
    hint: t('comfyuiDirsHint'),
    control: h('textarea', {
      'aria-label': t('comfyuiDirs'),
      className: 'dsh-ws-dialog-input dsh-ws-settings-text',
      onChange: event => edit('comfyuiDirs', event.target.value),
      placeholder: 'D:\\ComfyUI',
      rows: 3,
      spellCheck: false,
      style: { height: '64px', width: '240px', padding: '4px 6px', resize: 'vertical' },
      value: form.comfyuiDirs,
    }),
  }),
  h(FieldRow, {
    label: t('skillsDir'),
    hint: t('skillsDirHint', { current: config.skillsRoot ?? '' }),
    control: h('input', {
      'aria-label': t('skillsDir'),
      className: 'dsh-ws-dialog-input dsh-ws-settings-text',
      onChange: event => edit('skillsDir', event.target.value),
      placeholder: config.skillsRoot ?? '',
      spellCheck: false,
      type: 'text',
      value: form.skillsDir,
    }),
  }),
  h(Row, {
    label: t('test'),
    note: status === null ? undefined : status.text,
    control: h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
      h('button', {
        className: 'dsh-ws-text-button',
        disabled: busy || testing || undefined,
        onClick: () => void save(),
        type: 'button',
      }, busy ? t('saving') : t('save')),
      h('button', {
        className: 'dsh-ws-text-button',
        disabled: testing || busy || undefined,
        onClick: () => void test(),
        type: 'button',
      }, testing ? t('testing') : t('test')),
      status === null ? null : h('span', {
        role: status.tone === 'error' ? 'alert' : 'status',
        style: { color: status.tone === 'error' ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-label-secondary)' },
      }, status.text)),
  }))
}
