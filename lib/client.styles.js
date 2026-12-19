window.__ModuleLoader__.load({id:`@yishengjun8/dsh-workspace-studio`,chunk:`client.styles.js`,deps:[`./client.api.js`],factory:e=>{var t={exports:{}},n=t.exports;let r=e("./client.api.js");function i(e){return r.c(e,{method:`GET`,accept:`application/json`})}async function a(e,t){let n=await i(e),r=n[t];if(Array.isArray(r))return r;throw Error(typeof n.error==`string`?n.error:`unexpected response from ${e}`)}function o(e,t){return r.c(e,{method:`POST`,body:t})}function s(e,t){return r.c(e,{method:`POST`,body:t,contentType:`application/octet-stream`,accept:`application/json`})}function c(e,t){return r.c(e,{method:`POST`,body:t,accept:`application/json`})}function l(e){return r.c(e,{method:`GET`,binary:!0,accept:`*/*`})}function u(){if(typeof document>`u`||document.getElementById(`dsh-ws-comfyui-styles`)!==null)return;let e=document.createElement(`style`);e.id=`dsh-ws-comfyui-styles`,e.setAttribute(`data-plugin`,`workspace-studio`),e.textContent=`
/* --- shared primitives --- */
.dsc-card {
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  padding: 10px 12px;
  margin: 4px 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.dsc-card-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.dsc-badge {
  border-radius: 999px; padding: 1px 8px; font-size: 11px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
}
.dsc-badge--ok { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent); }
.dsc-badge--err { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent); }
/* Inline players inserted after video/audio links in chat replies (inline-media.ts). */
.dsc-inline-player { display: block; margin: 6px 0; }
.dsc-inline-player video { display: block; max-width: 100%; max-height: 360px; border-radius: 8px; background: transparent; }
.dsc-inline-player audio { display: block; width: min(100%, 480px); height: 40px; }
.dsc-files { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin-top: 4px; }
.dsc-file { font-size: 12px; color: var(--dsw-alias-label-secondary); text-decoration: none; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsc-file:hover { color: var(--dsw-alias-label-primary); text-decoration: underline; }
.dsc-meta { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsc-err { color: var(--dsw-alias-state-error-primary); font-size: 12px; margin: 4px 0; }
.dsc-ok { color: var(--dsw-alias-state-success-primary); font-size: 12px; margin: 4px 0; }
.dsc-form { display: flex; flex-direction: column; gap: 12px; max-width: 460px; }
.dsc-field label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px; color: var(--dsw-alias-label-primary); }
.dsc-input, .dsc-textarea {
  width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: transparent; color: inherit; font-size: 13px;
}
select.dsc-input { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); color-scheme: inherit; }
select.dsc-input option { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); }
.dsc-textarea { min-height: 90px; resize: vertical; font-family: ui-monospace, monospace; }
.dsc-hint { font-size: 12px; color: var(--dsw-alias-label-secondary); margin-top: 2px; }
.dsc-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsc-btn {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px;
  background: transparent; color: inherit; padding: 5px 12px; font-size: 13px; cursor: pointer;
}
.dsc-btn:disabled { opacity: 0.5; cursor: default; }
.dsc-btn--link { display: inline-block; text-decoration: none; }
/* --- header action trigger --- */
.dsc-trigger {
  display: inline-flex; align-items: center; gap: 5px;
  border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary);
  cursor: pointer; font-size: 13px; padding: 3px 8px; border-radius: 6px;
  white-space: nowrap;
}
.dsc-trigger:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); border-color: var(--dsw-alias-border-l1); }
.dsc-trigger[aria-pressed='true'] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.dsc-trigger-glyph { font-size: 13px; line-height: 1; }
/* --- connection reminder toast: fixed at the top of the page, mounted by the
   header trigger when the backend probe cannot reach ComfyUI. The probing
   state fades in after a short delay so a fast successful probe never paints;
   the fail state is sticky until dismissed or a later probe recovers. --- */
.dsc-conn-toast {
  position: fixed; top: 14px; left: 50%;
  z-index: 980;
  display: flex; align-items: flex-start; gap: 10px;
  max-width: min(560px, 92vw);
  padding: 10px 12px;
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.3);
  color: var(--dsw-alias-label-primary);
  font-size: 12px; line-height: 1.5;
  animation: dsc-conn-toast-in 0.16s ease-out both;
}
.dsc-conn-toast--probing { animation-delay: 0.45s; }
.dsc-conn-toast--ok { border-color: var(--dsw-alias-state-success-primary); }
.dsc-conn-toast--fail { border-color: var(--dsw-alias-state-error-primary); }
.dsc-conn-toast-dot { flex: none; width: 8px; height: 8px; margin-top: 5px; border-radius: 50%; }
.dsc-conn-toast--probing .dsc-conn-toast-dot { background: var(--dsw-alias-state-warn-primary); animation: dsc-conn-dot 1s ease-in-out infinite; }
.dsc-conn-toast--ok .dsc-conn-toast-dot { background: var(--dsw-alias-state-success-primary); }
.dsc-conn-toast--fail .dsc-conn-toast-dot { background: var(--dsw-alias-state-error-primary); }
.dsc-conn-toast-body { min-width: 0; }
.dsc-conn-toast-title { font-weight: 600; }
.dsc-conn-toast--fail .dsc-conn-toast-title { color: var(--dsw-alias-state-error-primary); }
.dsc-conn-toast--ok .dsc-conn-toast-title { color: var(--dsw-alias-state-success-primary); }
.dsc-conn-toast-text { color: var(--dsw-alias-label-secondary); margin-top: 2px; overflow-wrap: anywhere; }
.dsc-conn-toast-close { flex: none; border: none; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; font-size: 13px; padding: 2px 4px; line-height: 1; }
.dsc-conn-toast-close:hover { color: var(--dsw-alias-label-primary); }
@keyframes dsc-conn-toast-in { from { opacity: 0; transform: translate(-50%, -6px); } to { opacity: 1; transform: translate(-50%, 0); } }
@keyframes dsc-conn-dot { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
/* --- panel shell: floating window, percentage-anchored to the page header
   (top) and the composer (bottom), draggable by the header and resizable via
   the corner handle. Follows the host light/dark theme. --- */
.dsc-panel {
  position: fixed;
  top: var(--dsc-panel-top, 9%);
  right: var(--dsc-panel-right, 1.5%);
  bottom: var(--dsc-panel-bottom, 2%);
  width: var(--dsc-panel-width, 400px);
  max-width: min(92vw, 560px); min-width: 300px;
  z-index: 900;
  display: flex; flex-direction: column;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 14px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.28), 0 2px 8px rgba(0, 0, 0, 0.12);
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  user-select: none;
}
.dsc-panel--dragging { cursor: grabbing; }
.dsc-panel-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); cursor: grab; touch-action: none; }
.dsc-panel--dragging .dsc-panel-head { cursor: grabbing; }
.dsc-panel-resize {
  position: absolute; right: 0; bottom: 0; width: 16px; height: 16px;
  cursor: nwse-resize; touch-action: none;
  background: linear-gradient(135deg, transparent 50%, var(--dsw-alias-label-tertiary) 50%);
  border-bottom-right-radius: 14px;
  opacity: 0.55;
}
.dsc-panel-resize:hover { opacity: 1; }
.dsc-panel-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; }
.dsc-panel-head-actions { display: inline-flex; align-items: center; gap: 2px; }
.dsc-panel-reset { border: none; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; font-size: 13px; padding: 4px 6px; line-height: 1; }
.dsc-panel-reset:hover { color: var(--dsw-alias-label-primary); }
.dsc-panel-close { border: none; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; font-size: 14px; padding: 4px 8px; }
.dsc-panel-close:hover { color: var(--dsw-alias-label-primary); }
.dsc-tabs { display: flex; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dsc-tab {
  flex: 1; padding: 8px 4px; background: transparent; border: none;
  border-bottom: 2px solid transparent; color: var(--dsw-alias-label-secondary);
  cursor: pointer; font-size: 13px;
}
.dsc-tab--active { color: var(--dsw-alias-label-primary); border-bottom-color: var(--dsw-alias-brand-primary); }
.dsc-panel-body { flex: 1; overflow-y: auto; padding: 10px 12px; }
.dsc-toolbar { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; flex-wrap: wrap; }
.dsc-list { display: flex; flex-direction: column; gap: 8px; }
/* --- workflows tab --- */
.dsc-wf { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 8px 10px; background: var(--dsw-alias-bg-layer-1); transition: background 0.12s, border-color 0.12s; cursor: pointer; }
.dsc-wf:hover { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
.dsc-wf-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.dsc-wf--comfyui { display: flex; align-items: center; gap: 10px; }
.dsc-wf-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.dsc-wf-name { font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsc-wf-desc { color: var(--dsw-alias-label-secondary); font-size: 12px; margin: 2px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsc-wf-updated { color: var(--dsw-alias-label-tertiary); font-size: 11px; margin-top: 4px; }
.dsc-wf-actions { display: flex; gap: 6px; margin-top: 6px; }
.dsc-section { margin-top: 14px; }
.dsc-section-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
.dsc-section-title { font-weight: 600; font-size: 13px; }
.dsc-fold { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; margin-top: 10px; overflow: hidden; background: var(--dsw-alias-bg-layer-1); }
.dsc-fold summary { list-style: none; display: flex; align-items: center; gap: 6px; padding: 8px 10px; cursor: pointer; user-select: none; font-weight: 600; font-size: 13px; }
.dsc-fold summary::-webkit-details-marker { display: none; }
.dsc-fold summary::before { content: '▸'; font-size: 11px; color: var(--dsw-alias-label-secondary); transition: transform 0.15s; }
.dsc-fold[open] summary::before { transform: rotate(90deg); }
.dsc-fold summary:hover { background: var(--dsw-alias-bg-layer-2); }
.dsc-fold-body { padding: 0 10px 10px; }
.dsc-hint { color: var(--dsw-alias-label-secondary); font-size: 11px; margin: 2px 0 6px; white-space: pre-line; }
.dsc-badge { font-size: 11px; padding: 1px 8px; border-radius: 999px; }
.dsc-badge--ok { color: var(--dsw-alias-state-success-primary); border: 1px solid var(--dsw-alias-state-success-primary); }
.dsc-badge--warn { color: var(--dsw-alias-state-warn-primary); border: 1px solid var(--dsw-alias-state-warn-primary); }
.dsc-view-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.dsc-view-label { font-weight: 600; font-size: 12px; margin: 8px 0 4px; }
.dsc-node-list { margin: 0; padding-left: 18px; font-size: 12px; color: var(--dsw-alias-label-secondary); max-height: 180px; overflow-y: auto; }
.dsc-node-list li { margin: 2px 0; }
.dsc-textarea--view { min-height: 220px; resize: vertical; }
.dsc-derived { margin: 6px 0; display: flex; flex-direction: column; gap: 4px; }
.dsc-derived-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.dsc-derived-name { color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsc-dialog { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 10px; }
/* --- skill pack editor: file list beside a plain-text editor --- */
.dsc-skill { display: flex; gap: 12px; align-items: flex-start; flex-wrap: wrap; margin-top: 8px; }
.dsc-skill-files { flex: 0 0 190px; min-width: 160px; display: flex; flex-direction: column; gap: 6px; }
.dsc-skill-main { flex: 1 1 300px; min-width: 260px; display: flex; flex-direction: column; gap: 6px; }
.dsc-skill-bucket { display: flex; flex-direction: column; gap: 2px; }
/* Foldable pack directories: each folder renders as a <details> whose header
   stays put while its files collapse, keeping crowded packs scannable. */
.dsc-skill-fold { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; margin: 2px 0; }
.dsc-skill-fold summary { padding: 5px 10px; font-size: 12px; color: var(--dsw-alias-label-secondary); border-radius: 8px; }
.dsc-skill-fold[open] summary { color: var(--dsw-alias-label-primary); border-bottom: 1px solid var(--dsw-alias-border-l1); border-radius: 8px 8px 0 0; }
.dsc-skill-fold .dsc-skill-bucket { padding: 4px 6px 6px; }
.dsc-skill-file {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  border: 1px solid transparent; border-radius: 6px; background: transparent;
  color: inherit; font-size: 12px; padding: 4px 6px; cursor: pointer; text-align: left;
}
.dsc-skill-file:hover { background: var(--dsw-alias-bg-layer-2); }
.dsc-skill-file--active { border-color: var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
.dsc-skill-file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsc-skill-file-size { color: var(--dsw-alias-label-secondary); font-size: 11px; flex: none; }
.dsc-skill-create { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
.dsc-skill-editor-head { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; }
.dsc-skill-path { color: var(--dsw-alias-label-primary); }
.dsc-textarea--skill { min-height: 260px; font-size: 12px; line-height: 1.5; }
.dsc-skill-preview { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 6px; align-items: center; }
.dsc-skill-preview img { max-width: 100%; max-height: 320px; object-fit: contain; border-radius: 6px; }
.dsc-skill-dir { font-size: 11px; color: var(--dsw-alias-label-secondary); margin: 4px 0; word-break: break-all; }
.dsc-skill-flags { margin-top: 6px; }
.dsc-skill-footer { margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
.dsc-skill-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.dsc-skill-drop-hint { font-size: 11px; color: var(--dsw-alias-label-secondary); border: 1px dashed var(--dsw-alias-border-l1); border-radius: 6px; padding: 4px 6px; text-align: center; }
.dsc-dialog--danger { border-color: var(--dsw-alias-state-error-primary); }
.dsc-danger-text { color: var(--dsw-alias-state-error-primary); font-weight: 600; font-size: 12px; line-height: 1.5; }
.dsc-check { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.dsc-dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.dsc-extract-modes { display: flex; flex-direction: column; gap: 8px; margin: 10px 0; }
.dsc-mode { display: flex; flex-direction: column; gap: 2px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 8px 10px; cursor: pointer; }
.dsc-mode input { accent-color: var(--dsw-alias-brand-primary); }
.dsc-mode-label { font-size: 13px; }
/* --- assets tab --- */
.dsc-assets-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
.dsc-asset { position: relative; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; overflow: hidden; cursor: pointer; background: var(--dsw-alias-bg-layer-1); }
/* Destructive, so it only appears while the pointer is on the card. */
.dsc-asset-trash {
  position: absolute; top: 4px; right: 4px; width: 26px; height: 26px; padding: 0; line-height: 1;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-state-error-primary);
  font-size: 14px; cursor: pointer; opacity: 0; transition: opacity 0.12s;
}
.dsc-asset:hover .dsc-asset-trash, .dsc-asset-trash:focus-visible { opacity: 1; }
.dsc-asset-trash:hover { background: var(--dsw-alias-state-error-primary); color: #fff; }
.dsc-asset img, .dsc-asset video { width: 100%; height: 110px; object-fit: cover; display: block; background: #000; }
.dsc-asset-audio-icon { position: relative; width: 100%; height: 110px; box-sizing: border-box; padding: 0 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; background: #26702b; overflow: hidden; }
.dsc-asset-audio-icon-wave { position: absolute; inset: 0; width: 100%; height: 100%; }
.dsc-asset-audio-icon-sym { position: relative; width: 42px; height: 42px; color: #fff; }
.dsc-asset-audio-icon-name { position: relative; max-width: 100%; font-size: 11px; color: rgba(255, 255, 255, 0.9); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsc-asset--empty {
  height: 110px; padding: 8px; box-sizing: border-box;
  display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 4px;
  font-size: 11px; color: var(--dsw-alias-label-secondary); text-align: center;
}
.dsc-asset-meta { padding: 3px 6px; font-size: 11px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* Second meta line: the output filename, under the workflow name. */
.dsc-asset-file { padding-top: 0; font-size: 10px; opacity: 0.8; }
.dsc-asset--empty .dsc-asset-file { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
/* confirmation modal (asset deletion) */
.dsc-confirm { width: min(360px, 88vw); display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.32); }
.dsc-confirm-title { font-weight: 600; font-size: 14px; }
.dsc-confirm-body { font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.dsc-confirm-detail { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); word-break: break-all; max-height: 96px; overflow-y: auto; }
.dsc-confirm-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 4px; }
.dsc-btn--danger { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
.dsc-btn--danger:hover:not(:disabled) { background: var(--dsw-alias-state-error-primary); color: #fff; }
.dsc-asset-detail-media { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; }
.dsc-asset-detail-media img, .dsc-asset-detail-media video { width: 100%; max-height: 320px; object-fit: contain; background: #000; border-radius: 8px; }
.dsc-asset-detail-file { display: flex; align-items: center; justify-content: space-between; gap: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 6px 8px; }
.dsc-input--inline { width: auto; }
/* --- queue tab --- */
.dsc-queue-head { display: flex; gap: 8px; flex-wrap: wrap; }
.dsc-queue-item { display: flex; gap: 8px; align-items: center; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 6px 8px; font-size: 12px; flex-wrap: wrap; }
.dsc-queue-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 180px; }
.dsc-queue-meta { color: var(--dsw-alias-label-secondary); font-size: 11px; }
.dsc-queue-tracked { margin-top: 10px; display: flex; flex-direction: column; gap: 4px; }
.dsc-progress { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 90px; }
.dsc-progress-track { flex: 1; height: 6px; border-radius: 3px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
.dsc-progress-fill { height: 100%; background: #3b82f6; transition: width 0.4s; }
.dsc-progress:hover .dsc-progress-fill { background: #2563eb; }
.dsc-param-upload-wrap { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
.dsc-param-upload-wrap select { flex: 1; min-width: 0; }
.dsc-dropzone { flex: 1; min-width: 120px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 6px; padding: 5px 10px; font-size: 11px; color: var(--dsw-alias-label-secondary); text-align: center; cursor: pointer; transition: border-color 0.12s, color 0.12s; }
.dsc-dropzone:hover, .dsc-dropzone--over { border-color: #3b82f6; color: #3b82f6; }
.dsc-upload-select { position: relative; flex: 1; min-width: 0; }
.dsc-upload-select-btn { display: flex; align-items: center; gap: 6px; width: 100%; border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px; padding: 3px 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); cursor: pointer; font-size: 12px; text-align: left; }
.dsc-upload-select-btn:hover { border-color: var(--dsw-alias-border-l2); }
.dsc-upload-select-thumb { width: 36px; height: 24px; object-fit: cover; border-radius: 3px; background: var(--dsw-alias-bg-layer-2); flex: none; }
.dsc-upload-select-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.dsc-upload-select-pop { position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 30; max-height: 220px; overflow-y: auto; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); padding: 4px; }
.dsc-upload-select-item { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 6px; cursor: pointer; font-size: 12px; color: var(--dsw-alias-label-primary); }
.dsc-upload-select-item:hover { background: var(--dsw-alias-bg-layer-3); }
.dsc-upload-dock { margin-top: 14px; border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 10px; display: flex; flex-direction: column; gap: 8px; }
.dsc-upload-dock-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.dsc-upload-dock-title { font-weight: 600; font-size: 12px; color: var(--dsw-alias-label-primary); }
.dsc-upload-dock-zone { min-height: 44px; display: flex; align-items: center; justify-content: center; }
.dsc-upload-list { display: flex; flex-direction: column; gap: 4px; }
.dsc-upload-item { display: flex; align-items: center; gap: 8px; }
.dsc-upload-thumb { width: 40px; height: 28px; object-fit: cover; border-radius: 4px; background: var(--dsw-alias-bg-layer-2); flex: none; }
.dsc-upload-thumb--media { display: inline-flex; align-items: center; justify-content: center; font-size: 14px; }
.dsc-upload-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--dsw-alias-label-primary); }
.dsc-upload-select-item--active { background: var(--dsw-alias-bg-layer-3); }
/* --- load area: big preview + picker dialog (ComfyUI LoadImage-like) --- */
.dsc-loadarea { margin-top: 14px; border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 10px; display: flex; flex-direction: column; gap: 8px; }
.dsc-loadarea-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.dsc-loadarea-title { font-weight: 600; font-size: 12px; color: var(--dsw-alias-label-primary); }
/* load-area slots: slot 0 is the primary (big) source, the rest are thumbs.
   Each slot carries its own actions (add / clear media / delete slot). */
.dsc-loadslots { display: flex; flex-wrap: wrap; gap: 8px; }
/* One slot stretches across the panel; from two on they share a fixed width
   and wrap into rows. The × sits in the corner and appears on hover. */
.dsc-loadslot { position: relative; display: flex; flex-direction: column; gap: 4px; width: 128px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; padding: 6px; background: var(--dsw-alias-bg-layer-1); }
.dsc-loadslot--wide { width: 100%; }
.dsc-loadslot-pick { display: flex; flex-direction: column; align-items: center; gap: 4px; border: none; border-radius: 8px; padding: 0; background: transparent; color: inherit; cursor: pointer; width: 100%; }
.dsc-loadslot-media { width: 100%; height: 104px; object-fit: contain; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); }
.dsc-loadslot--wide .dsc-loadslot-media { height: 220px; }
.dsc-loadslot-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; width: 100%; height: 104px; border-radius: 6px; border: 1px dashed var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); font-size: 12px; }
.dsc-loadslot--wide .dsc-loadslot-empty { height: 120px; font-size: 13px; }
.dsc-loadslot-name { width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--dsw-alias-label-primary); text-align: center; }
.dsc-loadslot-index { color: var(--dsw-alias-label-tertiary); }
.dsc-loadslot-add { color: var(--dsw-alias-label-secondary); }
.dsc-loadslot-pick:hover .dsc-loadslot-add { color: var(--dsw-alias-brand-primary); }
.dsc-loadslot-x {
  position: absolute; top: 3px; right: 3px; width: 26px; height: 26px; padding: 0; line-height: 1;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 50%;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary);
  font-size: 18px; cursor: pointer; opacity: 0; transition: opacity 0.12s;
}
.dsc-loadslot:hover .dsc-loadslot-x, .dsc-loadslot-x:focus-visible { opacity: 1; }
.dsc-loadslot-x:hover { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.dsc-picker-player { width: 100%; border-radius: 6px; background: var(--dsw-alias-bg-layer-1); }
video.dsc-picker-player { max-height: 180px; }
.dsc-picker-player--audio { height: 34px; }
.dsc-loadslot-x:disabled { opacity: 0; cursor: default; }
.dsc-picker-card--none .dsc-picker-thumb--media { font-size: 26px; color: var(--dsw-alias-label-tertiary); }
/* picker overlay: dims the page, dialog floats in the center */
.dsc-picker-overlay { position: fixed; inset: 0; z-index: 9990; background: rgba(6, 8, 12, 0.6); display: flex; align-items: center; justify-content: center; padding: 24px; }
.dsc-picker { position: relative; display: flex; flex-direction: column; width: min(860px, 92vw); height: min(560px, 84vh); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; box-shadow: 0 16px 56px rgba(0, 0, 0, 0.5); overflow: hidden; }
.dsc-picker-toast { position: absolute; top: 54px; left: 50%; transform: translateX(-50%); z-index: 5; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-layer-1); padding: 6px 14px; border-radius: 8px; font-size: 12px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3); pointer-events: none; max-width: 80%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsc-picker-bar { display: flex; align-items: center; gap: 4px; padding: 8px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); flex-wrap: wrap; }
.dsc-picker-tab { border: 1px solid transparent; border-radius: 6px; padding: 4px 12px; font-size: 12px; cursor: pointer; background: transparent; color: var(--dsw-alias-label-primary); }
.dsc-picker-tab--active { background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-layer-1); }
.dsc-picker-tabs { display: flex; gap: 4px; }
.dsc-picker-type { flex: none; border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px; padding: 3px 8px; font-size: 12px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); }
.dsc-picker-upload { margin: 0 auto; flex: none; max-width: 200px; min-height: 32px; display: flex; align-items: center; justify-content: center; padding: 0 12px; font-size: 12px; white-space: nowrap; }
.dsc-picker-empty { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; color: var(--dsw-alias-label-tertiary); font-size: 13px; }
.dsc-picker-grid { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 12px; display: flex; gap: 10px; align-items: flex-start; }
.dsc-picker-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.dsc-picker-card { display: flex; flex-direction: column; gap: 4px; min-width: 0; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 6px; background: var(--dsw-alias-bg-layer-2); cursor: pointer; text-align: left; }
.dsc-picker-card:hover { border-color: #3b82f6; }
.dsc-picker-card--active { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 1px var(--dsw-alias-brand-primary); }
.dsc-picker-thumb { width: 100%; height: auto; object-fit: contain; border-radius: 6px; background: var(--dsw-alias-bg-layer-1); }
.dsc-picker-thumb--media { display: flex; align-items: center; justify-content: center; height: 100px; font-size: 22px; }
.dsc-picker-name { font-size: 13px; line-height: 1.5; padding: 2px 0; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsc-picker-card:hover .dsc-picker-name { color: var(--dsw-alias-brand-primary); }
/* --- workflow tags: filter bar, chips, editor --- */
.dsc-tag-filter { display: flex; justify-content: flex-end; padding: 6px 0 2px; }
.dsc-tag-chip { border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 2px 10px; font-size: 12px; cursor: pointer; background: transparent; color: var(--dsw-alias-label-primary); }
.dsc-tag-chip--active { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-layer-1); }
.dsc-tag-chip--mini { font-size: 11px; padding: 1px 8px; cursor: default; border: 1px solid var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
.dsc-wf-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }
.dsc-wf-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; min-width: 0; }
.dsc-wf-top .dsc-wf-tags { margin-top: 0; flex: none; justify-content: flex-end; }
.dsc-tag-editor { display: flex; flex-direction: column; gap: 6px; }
.dsc-tag-row { display: flex; flex-wrap: wrap; gap: 6px; }
.dsc-tag-input { max-width: 260px; }
.dsc-chip { border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 2px 10px; font-size: 12px; cursor: pointer; background: transparent; color: var(--dsw-alias-label-primary); }
.dsc-chip--active { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-layer-1); }
.dsc-badge--info { background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-layer-1); }
.dsc-badge--danger { background: var(--dsw-alias-state-error-primary); color: #fff; }
.dsc-queue-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.dsc-btn { border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px; padding: 2px 8px; font-size: 12px; cursor: pointer; background: transparent; color: var(--dsw-alias-label-primary); }
.dsc-btn--sm { padding: 1px 6px; font-size: 11px; }
.dsc-input--sm { padding: 3px 6px; font-size: 12px; }
.dsc-btn:disabled { opacity: 0.5; cursor: default; }
.dsc-job-item { display: flex; align-items: center; gap: 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 7px 10px; background: var(--dsw-alias-bg-layer-1); transition: background 0.12s, border-color 0.12s; }
.dsc-job-item:hover { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
.dsc-job-item--failed { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 55%, transparent); }
.dsc-job-item--cancelled { border-color: var(--dsw-alias-border-l2); opacity: 0.85; }
.dsc-badge--status { flex: none; font-weight: 600; }
.dsc-job-preview { width: 56px; height: 56px; flex: none; border-radius: 6px; object-fit: cover; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
.dsc-job-preview--clickable { cursor: zoom-in; }
/* --- lightbox: floating local panel, no full-screen dim --- */
.dsc-lightbox { position: fixed; inset: 0; z-index: 9999; background: transparent; display: flex; align-items: center; justify-content: center; }
.dsc-lightbox-body { position: relative; display: flex; flex-direction: column; align-items: center; gap: 10px; width: 90vw; padding: 12px 12px 10px; background: rgba(12, 14, 18, 0.88); border: 1px solid var(--dsw-alias-border-l2); border-radius: 14px; box-shadow: 0 12px 48px rgba(0, 0, 0, 0.45); }
.dsc-lightbox-img { width: 100%; height: 80vh; object-fit: contain; border-radius: 8px; }
.dsc-lightbox-media { max-width: 100%; max-height: 80vh; border-radius: 8px; }
.dsc-lightbox-meta { display: flex; align-items: center; gap: 14px; color: rgba(255, 255, 255, 0.75); font-size: 12px; }
.dsc-lightbox-download { border: 1px solid rgba(255, 255, 255, 0.35); border-radius: 999px; padding: 5px 16px; color: #fff; font-size: 12px; text-decoration: none; display: inline-block; }
.dsc-lightbox-download:hover { background: rgba(255, 255, 255, 0.12); }
.dsc-lightbox-close { position: absolute; top: clamp(4px, 0.6vw, 14px); right: clamp(4px, 0.6vw, 14px); z-index: 3; width: clamp(28px, 2.2vw, 48px); height: clamp(28px, 2.2vw, 48px); border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.35); background: transparent; color: #fff; font-size: clamp(13px, 1.1vw, 22px); line-height: 1; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.dsc-lightbox-close:hover { background: rgba(255, 255, 255, 0.12); }
.dsc-lightbox-nav { position: absolute; top: 0; bottom: 0; z-index: 2; width: clamp(64px, 7vw, 128px); display: flex; align-items: center; background: transparent; border: none; color: #fff; font-size: clamp(38px, 3.4vw, 84px); line-height: 1; cursor: pointer; opacity: 0.6; padding: 0; }
.dsc-lightbox-nav:hover { opacity: 1; color: var(--dsw-alias-brand-primary); background: rgba(255, 255, 255, 0.06); }
.dsc-lightbox-nav--prev { left: 0; justify-content: flex-start; padding-left: clamp(14px, 1.8vw, 36px); }
.dsc-lightbox-nav--next { right: 0; justify-content: flex-end; padding-right: clamp(14px, 1.8vw, 36px); }
.dsc-job-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dsc-job-name { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-primary); }
.dsc-job-mid { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.dsc-job-mid-right { display: flex; align-items: center; gap: 6px; flex: none; margin-left: auto; }
.dsc-job-bottom { display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--dsw-alias-label-secondary); min-width: 0; }
.dsc-job-duration { flex: none; }
.dsc-job-progress { color: #3b82f6; font-variant-numeric: tabular-nums; }
.dsc-job-menu { position: relative; flex: none; }
.dsc-job-menu-btn { border: none; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 15px; line-height: 1; padding: 3px 7px; border-radius: 6px; cursor: pointer; }
.dsc-job-menu-btn:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.dsc-job-menu-pop { position: absolute; right: 0; top: calc(100% + 4px); z-index: 950; min-width: 128px; padding: 4px; display: flex; flex-direction: column; gap: 2px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25); }
.dsc-job-menu-pop button { border: none; background: transparent; color: var(--dsw-alias-label-primary); text-align: left; font-size: 13px; padding: 6px 10px; border-radius: 6px; cursor: pointer; }
.dsc-job-menu-pop button:hover { background: var(--dsw-alias-bg-layer-3); }
.dsc-job-error { color: var(--dsw-alias-state-error-primary); font-size: 11px; margin-left: auto; flex: 1; min-width: 0; text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* --- parameter editor --- */
.dsc-params { display: flex; flex-direction: column; gap: 8px; }
.dsc-param-row { display: flex; flex-direction: column; gap: 6px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 6px 8px; }
.dsc-param-fields { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.dsc-param-default { min-width: 0; }
.dsc-param-meta { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.dsc-param-random { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.dsc-param-bool { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-primary); cursor: pointer; }
.dsc-param-advanced { display: flex; flex-direction: column; gap: 8px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 8px; padding: 8px; }
/* --- workflow preset transfer dialogs (export / import) --- */
.dsc-transfer { position: relative; display: flex; flex-direction: column; width: min(580px, 92vw); max-height: min(640px, 86vh); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; box-shadow: 0 16px 56px rgba(0, 0, 0, 0.5); overflow: hidden; }
.dsc-transfer-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dsc-transfer-title { font-weight: 600; font-size: 13px; color: var(--dsw-alias-label-primary); }
.dsc-transfer-body { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; overflow-y: auto; min-height: 0; }
.dsc-transfer-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dsc-transfer-list { display: flex; flex-direction: column; gap: 4px; }
.dsc-transfer-item { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; cursor: pointer; font-size: 12px; color: var(--dsw-alias-label-primary); }
.dsc-transfer-item:hover { border-color: var(--dsw-alias-brand-primary); }
.dsc-transfer-item--static, .dsc-transfer-item--static:hover { cursor: default; border-color: var(--dsw-alias-border-l1); }
.dsc-transfer-item--ok { border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 45%, transparent); }
.dsc-transfer-item--fail { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent); }
.dsc-transfer-item-name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 240px; }
.dsc-transfer-item-desc { color: var(--dsw-alias-label-tertiary); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; min-width: 40px; text-align: right; }
.dsc-transfer-actions { display: flex; gap: 8px; justify-content: flex-end; padding: 10px 12px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsc-transfer-note { padding: 6px 12px 0; }
.dsc-transfer-note .dsc-hint { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsc-transfer-drop { display: flex; align-items: center; justify-content: center; min-height: 150px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 10px; color: var(--dsw-alias-label-secondary); font-size: 13px; cursor: pointer; text-align: center; padding: 12px; transition: border-color 0.12s, color 0.12s; }
.dsc-transfer-drop:hover, .dsc-transfer-drop--over { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.dsc-transfer-empty { padding: 40px 12px; text-align: center; color: var(--dsw-alias-label-tertiary); font-size: 13px; }
.dsc-btn--primary { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-layer-1); }
.dsc-btn--primary:disabled { opacity: 0.5; cursor: default; }

/* --- workspace dock (the panel is now a center preview tab) --- */
.dsh-ws-comfy{display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dsh-ws-comfy-head{flex:none;display:flex;align-items:center;gap:7px;min-height:38px;padding:0 10px;border-bottom:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);box-sizing:border-box}
.dsh-ws-comfy-mark{flex:none;display:grid;place-items:center;width:22px;height:22px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);color:var(--dsw-alias-state-business-primary);font-size:12px}
.dsh-ws-comfy-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:650;color:var(--dsw-alias-label-primary)}
.dsh-ws-comfy-spacer{flex:1;min-width:0}
.dsh-ws-comfy-conn{min-width:0;max-width:48%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.dsh-ws-comfy-conn[data-status="ok"]{color:var(--dsw-alias-state-success-primary,var(--dsw-alias-label-secondary))}
.dsh-ws-comfy-conn[data-status="fail"]{color:var(--dsw-alias-state-error-primary,var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary)))}
.dsh-ws-comfy-head .dsh-ws-text-button{height:24px;padding:0 7px;font-size:11px}
.dsh-ws-comfy .dsc-tabs{flex:none;padding:0 10px;background:var(--dsw-alias-bg-layer-1)}
.dsh-ws-comfy .dsc-panel-body{min-height:0;padding:10px 12px;overscroll-behavior:contain}
@media (max-width:720px){
  .dsh-ws-comfy-head{min-height:34px;padding:0 8px;gap:5px}
  .dsh-ws-comfy-conn{display:none}
  .dsh-ws-comfy-head .dsh-ws-text-button{height:22px;padding:0 5px}
}

/* --- workflow workshop: two-pane library + run panel --- */
.dsh-ws-comfy .dsc-panel-body:has(.dsc-wshop){padding:0;overflow:hidden}
.dsc-wshop{position:relative;display:grid;grid-template-columns:286px minmax(0,1fr);grid-template-rows:minmax(0,1fr);height:100%;min-height:0;container-type:inline-size;overflow:hidden;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}
.dsc-wshop button{font:inherit}
.dsc-wshop-library{display:flex;flex-direction:column;min-width:0;min-height:0;padding:10px 10px 8px;overflow:hidden;background:var(--dsw-alias-bg-layer-1);border-right:1px solid var(--dsw-alias-border-l1)}
.dsc-wshop-lib-head{flex:none;display:flex;align-items:center;gap:6px;min-height:26px;margin-bottom:8px}
.dsc-wshop-lib-title{font-size:13px;font-weight:650;white-space:nowrap}
.dsc-wshop-count{flex:none;padding:1px 6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font-size:10px;font-variant-numeric:tabular-nums}
.dsc-wshop-lib-actions{flex:none;margin-left:auto;display:flex;align-items:center;gap:2px}
.dsc-wshop-tool{display:inline-flex;align-items:center;justify-content:center;min-height:22px;padding:2px 5px;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:11px;cursor:pointer;white-space:nowrap;box-sizing:border-box}
.dsc-wshop-tool:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}
.dsc-wshop-tool:disabled{opacity:.45;cursor:default}
.dsc-wshop-library-close{display:none;flex:none;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}
.dsc-wshop-library-close:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.dsc-wshop-search{flex:none;display:flex;align-items:center;gap:5px;height:30px;margin-bottom:7px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-2)}
.dsc-wshop-search > span{flex:none;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:1}
.dsc-wshop-search input{width:100%;min-width:0;border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary);font-size:11.5px}
.dsc-wshop-search input::placeholder{color:var(--dsw-alias-label-tertiary)}
.dsc-wshop-filters{flex:none;display:flex;flex-wrap:wrap;gap:4px;margin-bottom:7px}
.dsc-wshop-filters .dsc-chip{height:24px;padding:0 7px;font-size:10px;box-sizing:border-box}
.dsc-wshop-filters .dsc-chip span{margin-left:1px;font-size:9px;opacity:.7}
.dsc-wshop-tag-filter{flex:none;width:100%;height:27px;margin-bottom:8px;font-size:11px;box-sizing:border-box}
.dsc-wshop-lib-scroll{flex:1;min-height:0;overflow-y:auto;padding-right:3px}
.dsc-wshop-section{margin-bottom:12px}
.dsc-wshop-section-head{display:flex;align-items:center;gap:6px;margin-bottom:5px;color:var(--dsw-alias-label-tertiary);font-size:9.5px;font-weight:650;letter-spacing:.04em}
.dsc-wshop-section-title{white-space:nowrap}
.dsc-wshop-line{flex:1;height:1px;min-width:8px;background:var(--dsw-alias-border-l1)}
.dsc-wshop-section-count{flex:none;color:var(--dsw-alias-label-tertiary);font-size:10px;font-variant-numeric:tabular-nums}
.dsc-wshop-api-list,.dsc-wshop-canvas-list{display:flex;flex-direction:column;gap:5px}
.dsc-wshop-api{display:flex;align-items:flex-start;gap:8px;width:100%;min-width:0;padding:7px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer;box-sizing:border-box}
.dsc-wshop-api:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3)}
.dsc-wshop-api--active{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,var(--dsw-alias-bg-layer-2))}
.dsc-wshop-thumb{display:grid;place-items:center;width:46px;height:46px;flex:none;overflow:hidden;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-brand-primary)}
.dsc-wshop-thumb img,.dsc-wshop-thumb video{display:block;width:100%;height:100%;object-fit:cover}
.dsc-wshop-thumb-glyph{display:grid;place-items:center;font-size:18px;line-height:1}
.dsc-wshop-thumb-glyph svg{width:22px;height:22px}
.dsc-wshop-api-copy{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
.dsc-wshop-api-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;font-weight:650}
.dsc-wshop-api-desc{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:1.4}
.dsc-wshop-badges{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.dsc-wshop .dsc-badge{display:inline-flex;align-items:center;height:18px;padding:0 6px;border:0;border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:9.5px;line-height:1}
.dsc-wshop .dsc-badge--ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);color:var(--dsw-alias-state-success-primary)}
.dsc-wshop .dsc-badge--warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 15%,transparent);color:var(--dsw-alias-state-warn-primary)}
.dsc-wshop .dsc-badge--info{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent);color:var(--dsw-alias-brand-primary)}
.dsc-wshop .dsc-badge--danger{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 13%,transparent);color:var(--dsw-alias-state-error-primary)}
.dsc-wshop-canvas{display:flex;align-items:center;gap:3px;min-width:0}
.dsc-wshop-canvas-main{display:flex;align-items:center;gap:7px;flex:1;min-width:0;min-height:34px;padding:4px 5px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer;box-sizing:border-box}
.dsc-wshop-canvas-main:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}
.dsc-wshop-canvas-glyph{display:grid;place-items:center;flex:none;width:24px;height:24px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font-size:14px}
.dsc-wshop-canvas-copy{display:flex;flex-direction:column;gap:1px;flex:1;min-width:0}
.dsc-wshop-canvas-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,monospace;font-size:10px}
.dsc-wshop-canvas-meta{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:9px}
.dsc-wshop-canvas-view{flex:none;padding:2px 4px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary);font-size:9.5px;cursor:pointer}
.dsc-wshop-canvas-view:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.dsc-wshop-presets{flex:none;margin-top:6px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsc-wshop-presets summary{padding:2px 0;color:var(--dsw-alias-label-secondary);font-size:10px;cursor:pointer;user-select:none}
.dsc-wshop-preset-actions{display:flex;flex-wrap:wrap;gap:2px;margin-top:3px}
.dsc-wshop-lib-hint,.dsc-wshop-empty-filter{padding:7px 3px;color:var(--dsw-alias-label-tertiary);font-size:10.5px;line-height:1.5}
.dsc-wshop-main{display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--dsw-alias-bg-layer-1)}
.dsc-wshop-topbar{flex:none;display:flex;align-items:center;gap:7px;min-height:28px;padding:5px 12px 0}
.dsc-wshop-library-toggle{display:none;align-items:center;gap:4px;min-height:25px;padding:2px 7px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10.5px;cursor:pointer}
.dsc-wshop-breadcrumb{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:10px}
.dsc-wshop-main-scroll{flex:1;min-height:0;overflow-y:auto;padding:6px 12px 16px}
.dsc-wshop-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:220px;margin-top:10px;padding:24px;border:1px dashed var(--dsw-alias-border-l1);border-radius:10px;text-align:center}
.dsc-wshop-empty-title{color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600;line-height:1.5}
.dsc-wshop-empty-hint{max-width:560px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.5}
.dsc-wshop-banner{margin:4px 0 8px}
.dsc-wshop-banner--error{padding:7px 9px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 28%,transparent);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
.dsc-wshop-detail-head{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:8px}
.dsc-wshop-title-wrap{flex:1;min-width:220px}
.dsc-wshop-title-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dsc-wshop-title{margin:0;font-size:18px;font-weight:700;line-height:1.25;letter-spacing:-.01em}
.dsc-wshop-desc{margin:5px 0 0;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.5}
.dsc-wshop-idline{margin-top:4px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:1.5;overflow-wrap:anywhere}
.dsc-wshop-head-actions{display:flex;align-items:center;flex-wrap:wrap;gap:5px;padding-top:2px}
.dsc-wshop-link{padding:0;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font-size:10.5px;cursor:pointer;text-decoration:none}
.dsc-wshop-link:hover{text-decoration:underline}
.dsc-wshop-card-action{margin-left:auto}
.dsc-wshop-danger{margin:6px 0 10px;padding:8px 10px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 7%,transparent)}
.dsc-wshop-danger-title{margin-bottom:6px;color:var(--dsw-alias-state-error-primary);font-size:11.5px;font-weight:600}
.dsc-wshop-preflight{margin:6px 0 12px;padding:7px 10px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-success-primary) 28%,var(--dsw-alias-border-l1));border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 7%,transparent)}
.dsc-wshop-preflight--warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 30%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,transparent)}
.dsc-wshop-preflight-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dsc-wshop-preflight-glyph{display:grid;place-items:center;flex:none;width:18px;height:18px;border-radius:50%;background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 17%,transparent);color:var(--dsw-alias-state-success-primary);font-size:11px;font-weight:700}
.dsc-wshop-preflight--warn .dsc-wshop-preflight-glyph{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 17%,transparent);color:var(--dsw-alias-state-warn-primary)}
.dsc-wshop-preflight-title{font-size:11.5px;font-weight:650}
.dsc-wshop-chip{display:inline-flex;align-items:center;height:19px;padding:0 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:9.5px;white-space:nowrap}
.dsc-wshop-chip--warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 26%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent);color:var(--dsw-alias-state-warn-primary)}
.dsc-wshop-preflight-hint{margin-left:auto;color:var(--dsw-alias-label-tertiary);font-size:9.5px}
.dsc-wshop-issues{display:flex;flex-direction:column;gap:3px;margin-top:6px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsc-wshop-issue{color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:1.45}
.dsc-wshop-grid{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(280px,.9fr);gap:10px;align-items:start}
.dsc-wshop-card{min-width:0;padding:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);box-sizing:border-box}
.dsc-wshop-card-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px}
.dsc-wshop-card-head h3{margin:0;font-size:11.5px;font-weight:650}
.dsc-wshop-card-hint{color:var(--dsw-alias-label-tertiary);font-size:9.5px;line-height:1.4}
.dsc-wshop-field{display:flex;flex-direction:column;gap:4px;margin-bottom:9px}
.dsc-wshop-field:last-child{margin-bottom:0}
.dsc-wshop-field > label{color:var(--dsw-alias-label-secondary);font-size:10.5px}
.dsc-wshop-field-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-height:18px}
.dsc-wshop-field-head label{color:var(--dsw-alias-label-secondary);font-size:10.5px}
.dsc-wshop-field-head .dsc-wshop-link{margin-left:auto}
.dsc-wshop-check{display:inline-flex;align-items:center;gap:5px;color:var(--dsw-alias-label-secondary);font-size:10.5px;cursor:pointer}
.dsc-wshop-check input{margin:0;accent-color:var(--dsw-alias-brand-primary)}
.dsc-wshop-number{height:30px;font-size:11.5px}
.dsc-wshop-prompt-field{margin-bottom:9px}
.dsc-wshop-prompt-field:last-child{margin-bottom:0}
.dsc-wshop-prompt-input{min-height:132px;height:132px;resize:vertical;font-family:inherit;font-size:11.5px;line-height:1.55}
.dsc-wshop-prompt-foot{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px;color:var(--dsw-alias-label-tertiary);font-size:9.5px}
.dsc-wshop-prompt-refs{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}
.dsc-wshop-prompt-refs .dsc-tag-chip{padding:0 5px;font-size:9px}
.dsc-wshop-uploads{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.dsc-wshop-upload{display:flex;flex-direction:column;gap:5px;min-width:0;padding:6px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-sizing:border-box}
.dsc-wshop-upload-media{display:grid;place-items:center;width:100%;height:94px;overflow:hidden;border-radius:6px;background:var(--dsw-alias-bg-layer-2)}
.dsc-wshop-upload-media img,.dsc-wshop-upload-media video{display:block;width:100%;height:100%;object-fit:contain}
.dsc-wshop-upload-placeholder{color:var(--dsw-alias-label-tertiary);font-size:10px}
.dsc-wshop-upload-info{display:flex;flex-direction:column;gap:3px;min-width:0}
.dsc-wshop-upload-role{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:8.5px}
.dsc-wshop-upload-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,monospace;font-size:9px}
.dsc-wshop-upload-foot{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.dsc-wshop-upload-foot .dsc-btn{margin-left:auto}
.dsc-wshop-upload-fallback{align-self:flex-start}
.dsc-wshop-upload-warning{color:var(--dsw-alias-state-warn-primary);font-size:9px;line-height:1.4}
.dsc-wshop-card .dsc-loadarea{margin-top:10px;padding-top:8px}
.dsc-wshop-recent-media{position:relative;display:block;width:100%;height:128px;padding:0;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);cursor:pointer}
.dsc-wshop-recent-media:disabled{cursor:default;opacity:1}
.dsc-wshop-recent-media img,.dsc-wshop-recent-media video{display:block;width:100%;height:100%;object-fit:cover}
.dsc-wshop-play{position:absolute;top:50%;left:50%;display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;font-size:12px;transform:translate(-50%,-50%)}
.dsc-wshop-recent-body{display:flex;flex-direction:column;gap:4px}
.dsc-wshop-recent-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10.5px}
.dsc-wshop-recent-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:2px}
.dsc-wshop-recent-empty{padding:8px 0;color:var(--dsw-alias-label-tertiary);font-size:10.5px;line-height:1.5}
.dsc-wshop-recent-audio{font-size:28px;color:var(--dsw-alias-label-tertiary)}
.dsc-wshop-skill{grid-column:1 / -1;display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.dsc-wshop-skill .dsc-wshop-card-head{flex:1;min-width:150px;margin:0}
.dsc-wshop-skill-text{flex:1;min-width:180px;margin:0;color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:1.5}
.dsc-wshop-hint{margin-top:6px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:1.5}
.dsc-wshop-runbar{flex:none;display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;gap:10px;min-height:52px;padding:8px 12px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.dsc-wshop-run-summary{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:10.5px}
.dsc-wshop-run-glyph{display:grid;place-items:center;flex:none;width:18px;height:18px;border-radius:50%;background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 17%,transparent);color:var(--dsw-alias-state-success-primary);font-size:11px;font-weight:700}
.dsc-wshop-run-glyph--warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 17%,transparent);color:var(--dsw-alias-state-warn-primary)}
.dsc-wshop-run-hint{color:var(--dsw-alias-label-tertiary);font-size:9.5px}
.dsc-wshop-run-actions{display:flex;align-items:center;flex:none;gap:6px}
.dsc-wshop-run-btn{min-height:32px;padding:4px 14px;font-size:12px}
.dsc-wshop-backdrop{display:none}
.dsc-queue-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:8px}
.dsc-queue-stat{display:flex;align-items:baseline;gap:6px;min-width:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);box-sizing:border-box}
.dsc-queue-stat-value{font-size:18px;font-weight:700;line-height:1;font-variant-numeric:tabular-nums}
.dsc-queue-stat-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:10.5px}
.dsc-queue-info{margin-bottom:8px;padding:7px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font-size:10.5px;line-height:1.5}
.dsc-assets-toolbar{align-items:center}
.dsc-assets-search{flex:1;min-width:170px;max-width:360px;height:30px;font-size:12px;box-sizing:border-box}
.dsc-asset-kind-row{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.dsc-asset-kind-row .dsc-chip{height:26px;padding:0 8px;font-size:10.5px;box-sizing:border-box}
/* --- picker header + inline upload error --- */
.dsc-picker-head{flex:none;display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsc-picker-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:650;color:var(--dsw-alias-label-primary)}
.dsc-picker-close{display:grid;place-items:center;flex:none;width:26px;height:26px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}
.dsc-picker-close:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.dsc-picker-error{flex:none;margin:6px 10px 0;padding:6px 8px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 28%,transparent);border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:1.4;overflow-wrap:anywhere}
@container (max-width:860px){
  .dsc-wshop{grid-template-columns:1fr}
  .dsc-wshop-library{position:absolute;top:0;bottom:0;left:0;z-index:20;width:min(300px,88%);border-right:1px solid var(--dsw-alias-border-l2);box-shadow:10px 0 30px rgba(0,0,0,.28);transform:translateX(-105%);transition:transform .18s ease}
  .dsc-wshop--library-open .dsc-wshop-library{transform:translateX(0)}
  .dsc-wshop-library-close{display:inline-flex}
  .dsc-wshop-library-toggle{display:inline-flex}
  .dsc-wshop-grid{grid-template-columns:1fr}
  .dsc-wshop-skill{grid-column:auto}
  .dsc-wshop-backdrop{display:block;position:absolute;inset:0;z-index:15;background:rgba(0,0,0,.4);opacity:0;pointer-events:none;transition:opacity .18s ease}
  .dsc-wshop--library-open .dsc-wshop-backdrop{opacity:1;pointer-events:auto}
  .dsc-wshop-main-scroll{padding:6px 10px 14px}
  .dsc-wshop-preflight-hint{display:none}
}
@container (max-width:560px){
  .dsc-wshop-uploads{grid-template-columns:1fr}
}
`,document.head.append(e)}return Object.defineProperty(n,"a",{enumerable:!0,get:function(){return c}}),Object.defineProperty(n,"i",{enumerable:!0,get:function(){return a}}),Object.defineProperty(n,"n",{enumerable:!0,get:function(){return l}}),Object.defineProperty(n,"o",{enumerable:!0,get:function(){return o}}),Object.defineProperty(n,"r",{enumerable:!0,get:function(){return i}}),Object.defineProperty(n,"s",{enumerable:!0,get:function(){return s}}),Object.defineProperty(n,"t",{enumerable:!0,get:function(){return u}}),t.exports}});