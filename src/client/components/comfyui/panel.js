/**
 * The ComfyUI panel (shell.overlay, id 'comfyui.panel'): a floating panel
 * with three tabs — workflow library management, generated asset preview,
 * and the live ComfyUI queue. Draggable by its header and resizable via the
 * corner handle; geometry persists in localStorage. Renders null while closed
 * (the overlay layer is click-through, so nothing blocks the app underneath).
 */
import { Component, createElement as h, useCallback, useEffect, useRef, useState } from 'react';
import { getBinary, getJson, getList, postForm, postJson, postRaw } from "./api.js";
import { panelStore, usePanelOpen, usePanelTab } from "./panel-store.js";
import { ComfyUIIcon } from "./icons.js";
import { Lightbox } from './lightbox.js';
import { translate } from '../../locale/index.js';
import { useWorkshopActivation } from '../../workshop-activation.js';
const GEOM_KEY = 'dsh-comfyui-panel-geom';
function loadGeom() {
    try {
        const raw = localStorage.getItem(GEOM_KEY);
        if (raw === null)
            return {};
        const parsed = JSON.parse(raw);
        const geom = {};
        if (typeof parsed.x === 'number')
            geom.x = parsed.x;
        if (typeof parsed.y === 'number')
            geom.y = parsed.y;
        if (typeof parsed.width === 'number' && parsed.width >= 300)
            geom.width = parsed.width;
        if (typeof parsed.height === 'number' && parsed.height >= 200)
            geom.height = parsed.height;
        return geom;
    }
    catch {
        return {};
    }
}
function saveGeom(geom) {
    try {
        localStorage.setItem(GEOM_KEY, JSON.stringify(geom));
    }
    catch {
        // storage unavailable — geometry just won't persist
    }
}
/** Default panel width from styles.ts (`.dsc-panel` width var), used only to
 * estimate the panel extent while clamping a saved position. */
const PANEL_WIDTH_FALLBACK = 400;
/** Approx. height of the drag-handle band (`.dsc-panel-head`). */
const HEAD_BAND = 48;
/** Minimum margin kept between the panel and the viewport edge. */
const EDGE = 8;
/**
 * Clamp a top-left corner so the drag-handle band always stays inside the
 * viewport. The failure this prevents: once the header is pushed past the top
 * edge (or a saved position from a larger monitor no longer fits), there is no
 * grab surface left and the panel cannot be moved back at all.
 */
function clampPos(x, y, width, vw, vh) {
    const maxX = Math.max(EDGE, vw - width - EDGE);
    const maxY = Math.max(EDGE, vh - HEAD_BAND - EDGE);
    return { x: Math.min(Math.max(x, EDGE), maxX), y: Math.min(Math.max(y, EDGE), maxY) };
}
/** Snap persisted geometry back within reach of the cursor. Geometry that
 * never carried an explicit position (the CSS-anchored default) is returned
 * unchanged; geometry already inside the safe area keeps its object identity
 * so callers can skip pointless re-renders. */
function healGeom(geom, vw, vh) {
    if (geom.x === undefined || geom.y === undefined)
        return geom;
    const pos = clampPos(geom.x, geom.y, geom.width ?? PANEL_WIDTH_FALLBACK, vw, vh);
    if (pos.x === geom.x && pos.y === geom.y)
        return geom;
    return { ...geom, x: pos.x, y: pos.y };
}
/** Fallback suggestions when the config route has not answered yet; the
 * authoritative list comes from the host (`presetDirs`). */
const SKILL_FALLBACK_DIRS = ['references', 'scripts', 'assets'];
/** Imported binaries land in assets/; the editor previews these instead of
 * trying to read them as text. */
const SKILL_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'];
function isSkillImage(path) {
    const dot = path.lastIndexOf('.');
    return dot !== -1 && SKILL_IMAGE_EXTENSIONS.includes(path.slice(dot).toLowerCase());
}
/** Preset workflow classification tags (users can add custom ones). Stored as
 * plain text, so the tag identity is the label itself. */
const PRESET_TAGS = ['图生图', '文生图', '文生视频', '图生视频', '参考生视频', '文生音频', '参考生音频'];
const JOB_FILTERS = [
    { key: 'all', label: 'jobFilterAll' },
    { key: 'completed', label: 'jobFilterCompleted' },
    { key: 'failed', label: 'jobFilterFailed' },
    { key: 'cancelled', label: 'jobFilterCancelled' },
];
function shortId(promptId) {
    return promptId.length > 10 ? `${promptId.slice(0, 10)}…` : promptId;
}
/** Open a job's preview image URL (via the media proxy) when it has one. */
function previewUrlOf(job) {
    const preview = job.previewOutput;
    if (preview === undefined || preview === null || preview.filename === undefined || preview.filename === null)
        return null;
    return typeof preview.url === 'string' && preview.url !== '' ? preview.url : null;
}
/** Opens a generated image in a large overlay with prev/next navigation. */
/** Whether a node input is fed by a link ([nodeId, slot]) rather than a widget value. */
function isLinkValue(value) {
    return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number';
}
/** Short description of a node input's current value, for the advanced
 * picker's dropdown. */
function inputValueKind(value) {
    if (value === null)
        return 'null';
    if (Array.isArray(value))
        return 'array';
    if (typeof value === 'object')
        return 'object';
    return typeof value;
}
/** Read a parameter default as a boolean. Defaults saved before the editor
 * had a checkbox are strings ("true"/"false"), so they are coerced here rather
 * than silently reading as `true` for every non-empty string. */
function asBool(value) {
    if (typeof value === 'boolean')
        return value;
    if (typeof value === 'number')
        return value !== 0;
    return /^(true|1|yes|on)$/i.test(value.trim());
}
/** Tooltip for a number field: the declared type and bounds, when known. */
function numberRangeHint(param) {
    const parts = [param.numberKind ?? 'number'];
    if (param.min !== undefined || param.max !== undefined)
        parts.push(`${param.min ?? '-∞'} ~ ${param.max ?? '∞'}`);
    if (param.step !== undefined)
        parts.push(`step ${param.step}`);
    return parts.join(' · ');
}
function newParamId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
        return crypto.randomUUID();
    return `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}
/** Parse the draft workflow into a plain object (empty on invalid JSON). */
function parseDraftWorkflow(workflow) {
    if (typeof workflow !== 'string')
        return workflow;
    try {
        const parsed = JSON.parse(workflow);
        return typeof parsed === 'object' && parsed !== null ? parsed : {};
    }
    catch {
        return {};
    }
}
/** Resolve one authenticated input-file preview through the Host's signed media minting
    route, caching the capability URL for the page life so a menu with many options does not
    request the same file twice. */
const signedThumbCache = new Map();
function SignedThumb({ file, className }) {
    const [url, setUrl] = useState(() => signedThumbCache.get(file) ?? null);
    useEffect(() => {
        if (url !== null || file === '')
            return undefined;
        let live = true;
        postJson('/comfyui/media-url', { file, type: 'input' }).then((payload) => {
            if (!live || payload?.ok !== true || typeof payload.url !== 'string')
                return;
            signedThumbCache.set(file, payload.url);
            setUrl(payload.url);
        }, () => undefined);
        return () => { live = false; };
    }, [file, url]);
    return url === null ? null : h('img', { className, src: url, alt: '', loading: 'lazy' });
}
/** Skill-pack images live in the authenticated store, so fetch the bytes and display a
    short-lived object URL instead of pointing an <img> at a credentialed API route. */
function SkillImage({ workflowId, path, className }) {
    const [url, setUrl] = useState(null);
    useEffect(() => {
        let live = true;
        let objectUrl;
        getBinary(`/comfyui/workflows/skill/raw?id=${encodeURIComponent(workflowId)}&path=${encodeURIComponent(path)}`)
            .then((bytes) => {
            if (!live)
                return;
            objectUrl = URL.createObjectURL(new Blob([bytes]));
            setUrl(objectUrl);
        }, () => undefined);
        return () => {
            live = false;
            if (objectUrl !== undefined)
                URL.revokeObjectURL(objectUrl);
        };
    }, [workflowId, path]);
    return url === null ? null : h('img', { className, src: url, alt: path });
}
/**
 * Custom dropdown for loader-node file lists: each option shows a small
 * server-side thumbnail (images only; <select> cannot render images).
 */
function UploadSelect(props) {
    const [open, setOpen] = useState(false);
    const [live, setLive] = useState(null);
    const ref = useRef(null);
    // Keep the latest refresh callback without re-running the open-effect.
    const refreshRef = useRef(props.onRefresh);
    refreshRef.current = props.onRefresh;
    useEffect(() => {
        if (!open)
            return;
        const onDoc = (event) => {
            if (ref.current !== null && !ref.current.contains(event.target))
                setOpen(false);
        };
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [open]);
    // Pull the live file list from the server every time the menu opens, so
    // files uploaded elsewhere show up without reloading the workflow editor.
    useEffect(() => {
        if (!open)
            return;
        const fn = refreshRef.current;
        if (fn === undefined)
            return;
        let cancelled = false;
        void fn().then((latest) => {
            if (!cancelled && latest !== undefined)
                setLive(latest);
        });
        return () => { cancelled = true; };
    }, [open]);
    const options = live ?? props.options;
    const current = options.some((option) => String(option) === props.value) ? props.value : String(props.value);
    return h('div', { ref, className: 'dsc-upload-select' }, h('button', {
        className: 'dsc-upload-select-btn',
        onClick: () => setOpen(!open),
        title: String(current),
    }, props.kind === 'image' && String(props.value) !== ''
        ? h(SignedThumb, { className: 'dsc-upload-select-thumb', file: String(props.value) })
        : null, h('span', { className: 'dsc-upload-select-name' }, String(current))), open
        ? h('div', { className: 'dsc-upload-select-pop' }, options.map((option) => {
            const name = String(option);
            return h('div', {
                key: name,
                className: `dsc-upload-select-item${name === props.value ? ' dsc-upload-select-item--active' : ''}`,
                onClick: () => { props.onChange(name); setOpen(false); },
            }, props.kind === 'image'
                ? h(SignedThumb, { className: 'dsc-upload-select-thumb', file: name })
                : null, h('span', { className: 'dsc-upload-select-name' }, name));
        }))
        : null);
}
/** Merge a freshly fetched option list with the previous one (latest first,
 * deduped) so the dropdown never drops options mid-session. */
function mergeOptions(prev, latest) {
    const seen = new Set();
    const out = [];
    for (const item of [...latest, ...prev]) {
        const key = String(item);
        if (!seen.has(key)) {
            seen.add(key);
            out.push(item);
        }
    }
    return out;
}
/** Copy text to the clipboard; falls back to a hidden textarea when the
 * clipboard API is unavailable (non-secure LAN http). */
function copyText(text) {
    if (navigator.clipboard !== undefined) {
        return navigator.clipboard.writeText(text).then(() => true).catch(() => copyViaTextarea(text));
    }
    return Promise.resolve(copyViaTextarea(text));
}
function copyViaTextarea(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    let ok = false;
    try {
        ok = document.execCommand('copy');
    }
    catch {
        ok = false;
    }
    document.body.removeChild(textarea);
    return ok;
}
/** Read a file's pixel size in the browser (image only) and report it to the
 * plugin so the workflow output size can default to the source image. Returns
 * the size text for display, or undefined when unreadable. */
async function recordMediaSize(file, name) {
    try {
        const bitmap = await createImageBitmap(file);
        const width = bitmap.width;
        const height = bitmap.height;
        bitmap.close();
        await postJson('/comfyui/media-size', { name, width, height }).catch(() => undefined);
        return `${width}×${height}`;
    }
    catch {
        return undefined;
    }
}
/** SHA-256 hex digest (pure JS — crypto.subtle needs a secure context, which a
 * LAN http origin is not). Uses the standard padding/compression; the input is
 * any byte array. */
function sha256Hex(data) {
    const K = new Uint32Array([
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ]);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const len = data.length;
    const total = len + 1 + (((56 - ((len + 1) % 64)) + 64) % 64) + 8;
    const msg = new Uint8Array(total);
    msg.set(data);
    msg[len] = 0x80;
    const bitLenLo = (len * 8) >>> 0;
    const bitLenHi = Math.floor(len / 0x20000000);
    const dv = new DataView(msg.buffer);
    dv.setUint32(total - 8, bitLenHi);
    dv.setUint32(total - 4, bitLenLo);
    const w = new Uint32Array(64);
    for (let offset = 0; offset < total; offset += 64) {
        for (let i = 0; i < 16; i++)
            w[i] = dv.getUint32(offset + i * 4);
        for (let i = 16; i < 64; i++) {
            const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
            const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
        for (let i = 0; i < 64; i++) {
            const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
            const ch = (e & f) ^ (~e & g);
            const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
            const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (S0 + maj) >>> 0;
            h = g;
            g = f;
            f = e;
            e = (d + temp1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) >>> 0;
        }
        H[0] = (H[0] + a) >>> 0;
        H[1] = (H[1] + b) >>> 0;
        H[2] = (H[2] + c) >>> 0;
        H[3] = (H[3] + d) >>> 0;
        H[4] = (H[4] + e) >>> 0;
        H[5] = (H[5] + f) >>> 0;
        H[6] = (H[6] + g) >>> 0;
        H[7] = (H[7] + h) >>> 0;
    }
    let out = '';
    for (let i = 0; i < 8; i++)
        out += H[i].toString(16).padStart(8, '0');
    return out;
}
/** `image.png` + hash → `image_3f9a2b1c0d.png`: keeps the name readable while
 * making it content-unique, so re-uploading the same file reuses the name. */
function renameWithHash(original, hash) {
    const short = hash.slice(0, 10);
    const dot = original.lastIndexOf('.');
    const base = dot > 0 ? original.slice(0, dot) : original;
    const ext = dot > 0 ? original.slice(dot) : '';
    return `${base}_${short}${ext}`;
}
/** Upload a file with content-hash naming and dedup: same bytes → same file
 * name, and (for root uploads) the existing file is reused instead of creating
 * a duplicate. Returns the file name on the ComfyUI server. */
async function uploadDedup(file, subfolder) {
    const hash = sha256Hex(new Uint8Array(await file.arrayBuffer()));
    const dedup = subfolder === undefined || subfolder === '';
    if (dedup) {
        const lookup = await postJson('/comfyui/media-lookup', { hash }).catch(() => undefined);
        if (lookup !== undefined && lookup.ok === true && lookup.found === true && typeof lookup.name === 'string') {
            return lookup.name;
        }
    }
    const renamed = new File([file], renameWithHash(file.name, hash), { type: file.type });
    const form = new FormData();
    form.append('image', renamed);
    if (!dedup)
        form.append('subfolder', subfolder);
    const data = await postForm('/comfyui/upload', form);
    if (data.ok !== true || typeof data.name !== 'string')
        throw new Error(data.error ?? 'upload failed');
    if (dedup) {
        await postJson('/comfyui/media-hash', { hash, name: data.name }).catch(() => undefined);
    }
    return data.name;
}
/**
 * Parameter editor: lists the workflow's adjustable parameters (auto-detected
 * prompt/size/steps/seed) with editable name/label/default and a random
 * toggle for number parameters, plus an "advanced" picker that exposes any
 * node input as a custom parameter.
 */
function ParameterEditor(props) {
    const { t, params, workflow, onChange } = props;
    const [advanced, setAdvanced] = useState(false);
    const [advNode, setAdvNode] = useState('');
    const [advInput, setAdvInput] = useState('');
    const [advLabel, setAdvLabel] = useState('');
    const [recognizing, setRecognizing] = useState(false);
    const [recognizeError, setRecognizeError] = useState(null);
    const [uploading, setUploading] = useState({});
    // Raw text of number fields while they are being typed. Parsing on every
    // keystroke would swallow an in-progress decimal ("1." → 1), which is what
    // used to make float defaults impossible to enter.
    const [numDraft, setNumDraft] = useState({});
    const [hovered, setHovered] = useState(null);
    // Latest params/uploadFile for the global paste listener (bound once).
    const hoverRef = useRef(null);
    const latestRef = useRef({
        params,
        uploadFile: async () => undefined,
    });
    /** Re-fetch a parameter's live option list (ComfyUI input dir files) and
     * merge it into the stored options, so uploads made anywhere show up in the
     * dropdown without reloading the workflow editor. */
    const refreshOptions = async (param) => {
        const rawNode = workflow[param.nodeId];
        const classType = typeof rawNode?.class_type === 'string' ? rawNode.class_type : '';
        if (classType === '')
            return undefined;
        const result = (await postJson('/comfyui/workflows/input-options', { classType, inputKey: param.inputKey }));
        if (result.ok !== true || !Array.isArray(result.options))
            return undefined;
        const latest = result.options;
        const index = params.findIndex((entry) => entry.id === param.id);
        if (index !== -1 && params[index]?.options !== undefined) {
            update(index, { options: mergeOptions(params[index].options, latest) });
        }
        return latest;
    };
    /** Upload a dropped file through the plugin proxy into ComfyUI's input dir. */
    const uploadFile = async (param, file) => {
        setUploading((prev) => ({ ...prev, [param.id]: true }));
        try {
            const name = await uploadDedup(file, param.subfolder);
            void recordMediaSize(file, name);
            const index = params.findIndex((entry) => entry.id === param.id);
            if (index !== -1)
                update(index, { default: name });
            void refreshOptions(param);
        }
        finally {
            setUploading((prev) => ({ ...prev, [param.id]: false }));
        }
    };
    latestRef.current = { params, uploadFile };
    /** Global paste: Ctrl+V with the mouse hovering an upload parameter routes
     * the clipboard file (e.g. a screenshot) to that parameter — same mental
     * model as pasting an image into a chat input. */
    useEffect(() => {
        const onPaste = (event) => {
            const targetId = hoverRef.current;
            if (targetId === null)
                return;
            const file = event.clipboardData?.files?.[0];
            if (file === undefined)
                return;
            const param = latestRef.current.params.find((entry) => entry.id === targetId);
            if (param === undefined || param.upload === undefined)
                return;
            event.preventDefault();
            void latestRef.current.uploadFile(param, file);
        };
        document.addEventListener('paste', onPaste);
        return () => document.removeEventListener('paste', onPaste);
    }, []);
    /** Auto-generate the internal parameter name from the input key, deduped against existing params. */
    const genParamName = (base) => {
        let name = base;
        let index = 2;
        while (params.some((param) => param.name === name))
            name = `${base}_${index++}`;
        return name;
    };
    const nodeEntries = Object.entries(workflow).map(([id, raw]) => [id, raw]);
    const advNodeInfo = nodeEntries.find(([id]) => id === advNode)?.[1];
    // Widget-valued inputs are offered without filtering (the loader `upload`
    // pseudo-input included). Inputs currently fed by a link ([nodeId, slot])
    // are left out: they carry no value to edit, and exposing one only creates
    // a parameter that would fight the connection.
    const advInputs = advNodeInfo !== undefined && advNodeInfo.inputs !== undefined
        ? Object.entries(advNodeInfo.inputs).filter(([, value]) => !isLinkValue(value))
        : [];
    const selectedInput = advInputs.find(([key]) => key === advInput);
    /** Server-side auto-detection: prompt/size/steps/seed + dropdown options (object_info). */
    const recognize = async () => {
        if (recognizing)
            return;
        setRecognizing(true);
        setRecognizeError(null);
        try {
            const result = (await postJson('/comfyui/workflows/recognize', { workflow }));
            if (result.ok === true && Array.isArray(result.parameters)) {
                onChange(result.parameters);
                setAdvanced(false);
            }
            else {
                setRecognizeError(result.error ?? t('wfParamsRecognizeFailed'));
            }
        }
        catch {
            setRecognizeError(t('wfParamsRecognizeFailed'));
        }
        finally {
            setRecognizing(false);
        }
    };
    const update = (index, patch) => {
        onChange(params.map((param, i) => (i === index ? { ...param, ...patch } : param)));
    };
    const addAdvanced = async () => {
        if (advNode === '' || advInput === '' || selectedInput === undefined || advNodeInfo === undefined)
            return;
        const [, value] = selectedInput;
        // A linked or object-valued input has no widget value to start from: it
        // becomes a string parameter with an empty default, which the run path
        // reads as "leave the link alone unless a value is passed".
        const type = typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string';
        // Generic media-list heuristic: a string holding a JSON array of
        // {kind, file, ...} items (e.g. MiniMaxH3 media_state) becomes one
        // reference-slot parameter per item. Detection is shape-based, never
        // class-specific.
        const existingMedia = params.some((param) => param.nodeId === advNode && param.inputKey === advInput && param.upload === 'media');
        if (!existingMedia && typeof value === 'string') {
            let parsed;
            try {
                parsed = JSON.parse(value);
            }
            catch {
                parsed = undefined;
            }
            if (Array.isArray(parsed) && parsed.length > 0
                && parsed.every((item) => typeof item === 'object' && item !== null && typeof item.file === 'string')) {
                const items = parsed;
                const firstFile = items[0]?.file;
                const slash = typeof firstFile === 'string' ? firstFile.indexOf('/') : -1;
                const subfolder = typeof firstFile === 'string' && slash > 0 ? firstFile.slice(0, slash) : undefined;
                const added = items.map((item, i) => ({
                    id: newParamId(),
                    name: genParamName(`media_${i + 1}`),
                    label: `${t('wfRefSlot')}${i + 1}`,
                    type: 'string',
                    nodeId: advNode,
                    inputKey: advInput,
                    default: typeof item.name === 'string' ? item.name : '',
                    upload: 'media',
                    subfolder,
                }));
                onChange([...params, ...added]);
                setAdvanced(false);
                setAdvNode('');
                setAdvInput('');
                setAdvLabel('');
                return;
            }
        }
        // Ask the server for the node's dropdown options (object_info combos) and
        // whether this input is a loader file picker (upload kind).
        let options;
        let upload;
        let numberSpec;
        if (typeof advNodeInfo.class_type === 'string') {
            try {
                const result = (await postJson('/comfyui/workflows/input-options', { classType: advNodeInfo.class_type, inputKey: advInput }));
                if (result.ok === true && Array.isArray(result.options) && result.options.length > 0)
                    options = result.options;
                upload = result.upload;
                numberSpec = result.number;
            }
            catch {
                // options and the numeric type are a nice-to-have; fall back to free text
            }
        }
        onChange([...params, {
                id: newParamId(),
                name: genParamName(advInput),
                label: advLabel !== '' ? advLabel : `${advNode} · ${advInput}`,
                type,
                nodeId: advNode,
                inputKey: advInput,
                default: typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : '',
                numberKind: type === 'number' ? numberSpec?.kind : undefined,
                min: type === 'number' ? numberSpec?.min : undefined,
                max: type === 'number' ? numberSpec?.max : undefined,
                step: type === 'number' ? numberSpec?.step : undefined,
                options,
                upload,
            }]);
        setAdvanced(false);
        setAdvNode('');
        setAdvInput('');
        setAdvLabel('');
    };
    /** Update a parameter's default; DynamicCombo parents refresh their child (size) parameter. */
    const updateDefault = (index, value) => {
        update(index, { default: value });
        const param = params[index];
        if (param === undefined || typeof value !== 'string')
            return;
        if (param.options === undefined || param.options.length === 0)
            return;
        // Child parameter key is "<parent>.<child>" on the same node (e.g. aspect_ratio.size).
        const childIndex = params.findIndex((entry) => entry.nodeId === param.nodeId && entry.inputKey.startsWith(`${param.inputKey}.`));
        if (childIndex === -1)
            return;
        const child = params[childIndex];
        if (child === undefined)
            return;
        const rawNode = workflow[child.nodeId];
        const classType = typeof rawNode?.class_type === 'string' ? rawNode.class_type : '';
        void postJson('/comfyui/workflows/input-options', { classType, inputKey: param.inputKey, parentValue: value })
            .then((result) => {
            const data = result;
            if (data.ok === true && data.child !== undefined && childIndex < params.length) {
                update(childIndex, { options: data.child.options, default: data.child.default });
            }
        })
            .catch(() => undefined);
    };
    return h('div', { className: 'dsc-params' }, params.length === 0
        ? h('div', { className: 'dsc-hint' }, t('wfParamsEmpty'))
        : h('div', { className: 'dsc-list' }, params.map((param, index) => h('div', { key: param.id, className: 'dsc-param-row' }, h('div', { className: 'dsc-param-fields' }, h('input', {
            className: 'dsc-input dsc-input--sm',
            value: param.label,
            placeholder: t('wfParamLabel'),
            onChange: (event) => update(index, { label: event.target.value }),
        })), param.upload === 'media'
            ? h('div', {
                className: 'dsc-param-upload-wrap',
                onMouseEnter: () => { hoverRef.current = param.id; setHovered(param.id); },
                onMouseLeave: () => { hoverRef.current = null; setHovered(null); },
            }, h('input', {
                className: 'dsc-input dsc-input--sm dsc-param-default',
                value: String(param.default),
                placeholder: t('wfMediaEmpty'),
                title: `${param.subfolder ?? ''}/`,
                onChange: (event) => updateDefault(index, event.target.value),
            }), h('label', {
                className: hovered === param.id ? 'dsc-dropzone dsc-dropzone--over' : 'dsc-dropzone',
                title: t('wfPasteHint'),
                tabIndex: 0,
                onDragOver: (event) => event.preventDefault(),
                onDrop: (event) => {
                    event.preventDefault();
                    const file = event.dataTransfer?.files?.[0];
                    if (file !== undefined)
                        void uploadFile(param, file);
                },
                onPaste: (event) => {
                    const file = event.clipboardData?.files?.[0];
                    if (file !== undefined)
                        void uploadFile(param, file);
                },
            }, h('input', {
                type: 'file',
                style: { display: 'none' },
                onChange: (event) => {
                    const file = event.target.files?.[0];
                    if (file !== undefined)
                        void uploadFile(param, file);
                    event.target.value = '';
                },
            }), uploading[param.id] === true ? t('wfParamsUploading') : t('wfParamsDrop')), h('button', { className: 'dsc-btn', onClick: () => updateDefault(index, '') }, t('wfMediaClear')))
            : param.upload !== undefined
                ? h('div', {
                    className: 'dsc-param-upload-wrap',
                    onMouseEnter: () => { hoverRef.current = param.id; setHovered(param.id); },
                    onMouseLeave: () => { hoverRef.current = null; setHovered(null); },
                }, param.options !== undefined && param.options.length > 0
                    ? h(UploadSelect, {
                        value: String(param.default),
                        options: param.options,
                        kind: param.upload,
                        onChange: (value) => updateDefault(index, value),
                        onRefresh: () => refreshOptions(param),
                    })
                    : null, h('label', {
                    className: hovered === param.id ? 'dsc-dropzone dsc-dropzone--over' : 'dsc-dropzone',
                    title: t('wfPasteHint'),
                    tabIndex: 0,
                    onDragOver: (event) => event.preventDefault(),
                    onDrop: (event) => {
                        event.preventDefault();
                        const file = event.dataTransfer?.files?.[0];
                        if (file !== undefined)
                            void uploadFile(param, file);
                    },
                    onPaste: (event) => {
                        const file = event.clipboardData?.files?.[0];
                        if (file !== undefined)
                            void uploadFile(param, file);
                    },
                }, h('input', {
                    type: 'file',
                    style: { display: 'none' },
                    onChange: (event) => {
                        const file = event.target.files?.[0];
                        if (file !== undefined)
                            void uploadFile(param, file);
                        event.target.value = '';
                    },
                }), uploading[param.id] === true ? t('wfParamsUploading') : `${t('wfParamsDrop')} ${t(`uploadKind_${param.upload}`)}`))
                : (param.options !== undefined && param.options.length > 0)
                    ? h('select', {
                        className: 'dsc-input dsc-input--sm dsc-param-default',
                        value: String(param.default),
                        onChange: (event) => updateDefault(index, event.target.value),
                    }, param.options.map((option) => h('option', { key: String(option), value: String(option) }, String(option))))
                    : param.type === 'string'
                        ? h('textarea', {
                            className: 'dsc-input dsc-param-default',
                            rows: 2,
                            value: String(param.default),
                            placeholder: t('wfParamDefault'),
                            onChange: (event) => updateDefault(index, event.target.value),
                        })
                        : param.type === 'boolean'
                            ? h('label', { className: 'dsc-param-bool dsc-param-default' }, h('input', {
                                type: 'checkbox',
                                checked: asBool(param.default),
                                onChange: (event) => updateDefault(index, event.target.checked),
                            }), h('span', null, asBool(param.default) ? 'true' : 'false'))
                            : param.type === 'number'
                                ? h('input', {
                                    className: 'dsc-input dsc-input--sm dsc-param-default',
                                    inputMode: param.numberKind === 'int' ? 'numeric' : 'decimal',
                                    value: numDraft[param.id] ?? String(param.default),
                                    placeholder: t('wfParamDefault'),
                                    title: numberRangeHint(param),
                                    onChange: (event) => {
                                        const raw = event.target.value;
                                        setNumDraft((prev) => ({ ...prev, [param.id]: raw }));
                                        const parsed = Number(raw);
                                        if (raw.trim() !== '' && Number.isFinite(parsed))
                                            updateDefault(index, parsed);
                                    },
                                    onBlur: () => {
                                        // Commit: an int input rounds, an empty/garbled field falls
                                        // back to 0, and the draft is dropped so the stored value
                                        // shows through again.
                                        const raw = numDraft[param.id];
                                        setNumDraft((prev) => {
                                            const next = { ...prev };
                                            delete next[param.id];
                                            return next;
                                        });
                                        if (raw === undefined)
                                            return;
                                        const parsed = Number(raw);
                                        const value = raw.trim() === '' || !Number.isFinite(parsed) ? 0 : parsed;
                                        updateDefault(index, param.numberKind === 'int' ? Math.round(value) : value);
                                    },
                                })
                                : h('input', {
                                    className: 'dsc-input dsc-input--sm dsc-param-default',
                                    value: String(param.default),
                                    placeholder: t('wfParamDefault'),
                                    onChange: (event) => updateDefault(index, event.target.value),
                                }), h('div', { className: 'dsc-param-meta' }, h('span', { className: 'dsc-meta' }, `${param.type}${param.type === 'number' ? `/${param.numberKind ?? '?'}` : ''} · #${param.nodeId}.${param.inputKey}`), param.type === 'number'
            ? h('label', { className: 'dsc-param-random' }, h('input', {
                type: 'checkbox',
                checked: param.random === true,
                onChange: (event) => update(index, { random: event.target.checked }),
            }), h('span', null, t('wfParamRandom')))
            : null, h('button', { className: 'dsc-btn', onClick: () => onChange(params.filter((_, i) => i !== index)) }, t('wfParamDelete')))))), h('div', { className: 'dsc-toolbar' }, h('button', { className: 'dsc-btn', disabled: recognizing, onClick: () => { void recognize(); } }, recognizing ? t('wfParamsRecognizing') : t('wfParamsRecognize')), h('button', { className: 'dsc-btn', onClick: () => setAdvanced(!advanced) }, t('wfParamsAdd'))), recognizeError !== null ? h('div', { className: 'dsc-hint dsc-hint--error' }, recognizeError) : null, advanced
        ? h('div', { className: 'dsc-param-advanced' }, h('div', { className: 'dsc-param-fields' }, h('select', {
            className: 'dsc-input dsc-input--sm',
            value: advNode,
            onChange: (event) => { setAdvNode(event.target.value); setAdvInput(''); },
        }, h('option', { value: '' }, '—'), nodeEntries.map(([id, node]) => h('option', { key: id, value: id }, `#${id} ${node.class_type ?? ''}`))), advNodeInfo !== undefined
            ? h('select', {
                className: 'dsc-input dsc-input--sm',
                value: advInput,
                onChange: (event) => setAdvInput(event.target.value),
            }, h('option', { value: '' }, '—'), advInputs.map(([key, value]) => h('option', { key, value: key }, `${key} (${inputValueKind(value)})`)))
            : null, h('input', {
            className: 'dsc-input dsc-input--sm',
            value: advLabel,
            placeholder: t('wfParamCustomLabel'),
            onChange: (event) => setAdvLabel(event.target.value),
        }), h('button', { className: 'dsc-btn', disabled: advNode === '' || advInput === '', onClick: () => { void addAdvanced(); } }, t('wfParamAdd'))), h('div', { className: 'dsc-hint' }, t('wfParamCustomHint')))
        : null);
}
function formatTs(ts) {
    const date = new Date(ts);
    return Number.isNaN(date.getTime()) ? ts : date.toLocaleString();
}
function formatBytes(bytes) {
    if (bytes === undefined)
        return '';
    if (bytes < 1024)
        return `${bytes} B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
/** The panel shell: header (drag handle), tabs, and the active tab body. */
export function ComfyUIPanel({ t }) {
    const open = usePanelOpen();
    const tab = usePanelTab();
    const [geom, setGeom] = useState(() => healGeom(loadGeom(), window.innerWidth, window.innerHeight));
    const [dragging, setDragging] = useState(null);
    const [lightbox, setLightbox] = useState(null);
    const panelRef = useRef(null);
    const dragRef = useRef(null);
    const openPreview = (images, kinds, index) => setLightbox({ images, kinds, index });
    useEffect(() => {
        if (open) {
            // The window may have been resized or moved to another monitor while the
            // panel was closed, or the saved position may predate the reachability
            // clamp — snap a header that ended up out of reach back into the viewport.
            setGeom((prev) => healGeom(prev, window.innerWidth, window.innerHeight));
            return;
        }
        saveGeom(geom);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);
    // While the panel is open, keep the header reachable across viewport
    // resizes too (shrinking the window can otherwise strand it off-screen).
    useEffect(() => {
        if (!open)
            return;
        const onResize = () => setGeom((prev) => healGeom(prev, window.innerWidth, window.innerHeight));
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, [open]);
    const startDrag = (event, mode) => {
        if (event.button !== 0)
            return;
        if (mode === 'move') {
            const target = event.target;
            if (target !== null && target.closest('button, input, textarea, select, a, label'))
                return;
        }
        const rect = panelRef.current?.getBoundingClientRect();
        if (rect === undefined)
            return;
        dragRef.current = {
            startX: event.clientX, startY: event.clientY,
            origX: rect.left, origY: rect.top, width: rect.width, height: rect.height,
        };
        setDragging(mode);
        const el = event.currentTarget;
        if (el !== null && typeof el.setPointerCapture === 'function')
            el.setPointerCapture(event.pointerId);
    };
    const moveDrag = (event) => {
        const d = dragRef.current;
        if (d === null)
            return;
        if (dragging === 'move') {
            // Clamp while dragging so the header can never be pushed out of reach.
            const pos = clampPos(Math.round(d.origX + event.clientX - d.startX), Math.round(d.origY + event.clientY - d.startY), d.width, window.innerWidth, window.innerHeight);
            setGeom((prev) => ({ ...prev, x: pos.x, y: pos.y }));
        }
        else if (dragging === 'resize') {
            const width = Math.max(300, Math.min(720, d.width + event.clientX - d.startX));
            const height = Math.max(200, Math.min(Math.max(300, window.innerHeight - 40), d.height + event.clientY - d.startY));
            setGeom((prev) => ({ ...prev, width, height }));
        }
    };
    const endDrag = () => {
        if (dragRef.current === null)
            return;
        dragRef.current = null;
        setDragging(null);
        setGeom((prev) => {
            saveGeom(prev);
            return prev;
        });
    };
    if (!open)
        return null;
    const panelStyle = {};
    if (geom.x !== undefined && geom.y !== undefined) {
        panelStyle.left = `${geom.x}px`;
        panelStyle.top = `${geom.y}px`;
        panelStyle.right = 'auto';
        panelStyle.bottom = 'auto';
    }
    if (geom.width !== undefined)
        panelStyle.width = `${geom.width}px`;
    if (geom.height !== undefined)
        panelStyle.height = `${geom.height}px`;
    return h('div', { ref: panelRef, className: `dsc-panel${dragging !== null ? ' dsc-panel--dragging' : ''}`, style: panelStyle }, h('div', {
        className: 'dsc-panel-head',
        onPointerDown: (event) => startDrag(event, 'move'),
        onPointerMove: (event) => moveDrag(event),
        onPointerUp: () => endDrag(),
        onPointerCancel: () => endDrag(),
    }, h('span', { className: 'dsc-panel-title' }, h('span', { className: 'dsc-trigger-glyph' }, h(ComfyUIIcon)), h('span', null, t('panelTitle'))), h('span', { className: 'dsc-panel-head-actions' }, h('button', {
        className: 'dsc-panel-reset',
        type: 'button',
        title: t('panelReset'),
        'aria-label': t('panelReset'),
        onClick: () => {
            // Restore the CSS-anchored default (right side, 400px wide) and
            // clear the stored geometry so the default also survives refresh.
            setGeom({});
            try {
                localStorage.removeItem(GEOM_KEY);
            }
            catch {
                // storage unavailable — nothing persisted anyway
            }
        },
    }, '↺'), h('button', {
        className: 'dsc-panel-close',
        'aria-label': t('close'),
        onClick: () => panelStore.close(),
    }, '✕'))), h('div', { className: 'dsc-tabs' }, h(TabButton, { t, active: tab === 'workflows', label: t('tabWorkflows'), onClick: () => panelStore.setTab('workflows') }), h(TabButton, { t, active: tab === 'assets', label: t('tabAssets'), onClick: () => panelStore.setTab('assets') }), h(TabButton, { t, active: tab === 'queue', label: t('tabQueue'), onClick: () => panelStore.setTab('queue') })), h('div', { className: 'dsc-panel-body' }, 
    // Keyed by tab: switching tabs gives a crashed tab a fresh attempt.
    h(TabBoundary, { key: tab, t }, tab === 'workflows' ? h(WorkflowsTab, {
        t,
        onPreview: openPreview,
        onOpenQueue: () => panelStore.setTab('queue'),
        onOpenAssets: () => panelStore.setTab('assets'),
    })
        : tab === 'assets' ? h(AssetsTab, { t, onPreview: openPreview })
            : h(QueueTab, { t, onPreview: openPreview }))), lightbox !== null ? h(Lightbox, {
        t,
        images: lightbox.images,
        kinds: lightbox.kinds,
        index: lightbox.index,
        onClose: () => setLightbox(null),
        onIndex: (index) => setLightbox({ images: lightbox.images, kinds: lightbox.kinds, index }),
    }) : null, h('div', {
        className: 'dsc-panel-resize',
        onPointerDown: (event) => startDrag(event, 'resize'),
        onPointerMove: (event) => moveDrag(event),
        onPointerUp: () => endDrag(),
        onPointerCancel: () => endDrag(),
    }));
}
function TabButton(props) {
    return h('button', {
        className: props.active ? 'dsc-tab dsc-tab--active' : 'dsc-tab',
        onClick: props.onClick,
    }, props.label);
}
function ErrorNote({ t, message }) {
    return h('div', { className: 'dsc-err' }, `${t('error')}: ${message}`);
}
/**
 * Catches a tab's render error and shows it in place. Without this the host's
 * slot error boundary swallows the whole overlay silently, so a tab crash
 * reads as "clicking the button does nothing" with a clean console (Issue #5).
 */
class TabBoundary extends Component {
    state = { error: null };
    static getDerivedStateFromError(error) {
        return { error: error instanceof Error ? error : new Error(String(error)) };
    }
    componentDidCatch(error) {
        console.error('[dsh-comfyui] panel tab render error', error);
    }
    render() {
        if (this.state.error !== null)
            return h(ErrorNote, { t: this.props.t, message: this.state.error.message });
        return this.props.children;
    }
}
/** Load area at the bottom of the workflow library, modeled on the ComfyUI
 * LoadImage node — a list of **slots** rather than a single image.
 *
 * A lone slot stretches across the panel; from two slots on they share a
 * fixed width and wrap into rows. A slot is either filled with a file or
 * empty (added but not yet picked, or emptied through the picker's "空"
 * tile); the whole card is the pick button, and hovering reveals an × in the
 * corner that removes the slot. Filled slots feed the workflow's loader
 * parameters in order, so a run that takes two reference images picks up
 * slots 1 and 2 without the agent naming files. */
function LoadArea(props) {
    const [slots, setSlots] = useState([]);
    const [files, setFiles] = useState([]);
    // Latest onChange without making the fetch callback depend on an inline
    // parent function (which would restart the fetch on every parent render).
    const onChangeRef = useRef(props.onChange);
    onChangeRef.current = props.onChange;
    /** Slot index the picker is currently filling; null = picker closed. */
    const [pickerFor, setPickerFor] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const refresh = useCallback(async () => {
        const data = (await getJson('/comfyui/loadarea').catch(() => undefined));
        if (data?.ok === true) {
            // `slots` is the current contract; `current` is the older single-image
            // payload, kept working so a stale client/server pair still shows something.
            const nextSlots = data.slots ?? (data.current !== null && data.current !== undefined ? [data.current] : []);
            const nextFiles = data.files ?? [];
            setSlots(nextSlots);
            setFiles(nextFiles);
            onChangeRef.current?.({ slots: nextSlots, files: nextFiles });
        }
    }, []);
    useEffect(() => { void refresh(); }, [refresh, props.refreshKey]);
    const post = async (body) => {
        setBusy(true);
        setError(null);
        try {
            const data = await postJson('/comfyui/current-image', body);
            if (data.ok !== true)
                throw new Error(data.error ?? 'request failed');
            await refresh();
            return true;
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
            return false;
        }
        finally {
            setBusy(false);
        }
    };
    const upload = async (file) => {
        setBusy(true);
        setError(null);
        try {
            const name = await uploadDedup(file);
            const sizeText = await recordMediaSize(file, name);
            await refresh();
            props.onNotice(`${props.t('wfUploaded')}：${name}${sizeText !== undefined ? `（${sizeText}）` : ''}`);
            return name;
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
            throw cause;
        }
        finally {
            setBusy(false);
        }
    };
    const pick = async (file) => {
        const index = pickerFor;
        setPickerFor(null);
        const ok = await post({ name: file.name, kind: file.kind, source: file.source, ...(index !== null ? { index } : {}) });
        if (ok)
            props.onNotice(`${props.t('wfLoadPicked')}：${file.name}`);
    };
    /** "＋ 添加加载区": opens a slot and goes straight to the picker for it, so
     * adding material is one gesture; closing the picker leaves the empty slot. */
    const addSlot = async () => {
        const index = slots.length;
        if (await post({ action: 'addSlot' }))
            setPickerFor(index);
    };
    const loaded = slots.filter((slot) => slot !== null).length;
    return h('div', { className: 'dsc-loadarea' }, h('div', { className: 'dsc-loadarea-head' }, h('span', { className: 'dsc-loadarea-title' }, props.t('wfLoadArea')), h('span', { className: 'dsc-meta' }, slots.length === 0
        ? props.t('wfLoadEmpty')
        : props.t('wfLoadSummary', { slots: slots.length, loaded }))), h('div', { className: 'dsc-loadslots' }, slots.map((slot, index) => h(LoadSlot, {
        key: index,
        t: props.t,
        slot,
        index,
        busy,
        // A single slot fills the panel width; two or more share a fixed one.
        wide: slots.length === 1,
        onPick: () => setPickerFor(index),
        onRemove: () => { void post({ action: 'removeSlot', index }); },
    }))), h('div', { className: 'dsc-toolbar' }, h('button', { className: 'dsc-btn', disabled: busy, onClick: () => { void addSlot(); } }, props.t('wfLoadAddSlot'))), pickerFor !== null
        ? h(LoadPicker, {
            t: props.t,
            files,
            current: (pickerFor < slots.length ? slots[pickerFor]?.name : undefined) ?? null,
            onUpload: upload,
            onPick: pick,
            // First tile of the grid: empties the slot without removing it.
            onClear: () => { const index = pickerFor; setPickerFor(null); void post({ action: 'clear', index }); },
            onClose: () => setPickerFor(null),
        })
        : null, error !== null ? h('div', { className: 'dsc-hint dsc-hint--error' }, error) : null);
}
/** One load-area slot card. The card is the pick button (empty slots show
 * "加载位 N / 添加素材"); the × in the corner, revealed on hover, removes the
 * slot. Emptying a slot without removing it is done from the picker's "空"
 * tile, so the card carries no button row of its own. */
function LoadSlot(props) {
    const { t, slot, index } = props;
    const size = slot?.width !== undefined && slot.height !== undefined ? `（${slot.width}×${slot.height}）` : '';
    return h('div', { className: props.wide ? 'dsc-loadslot dsc-loadslot--wide' : 'dsc-loadslot' }, h('button', {
        className: 'dsc-loadslot-pick',
        onClick: props.onPick,
        disabled: props.busy,
        title: slot !== null ? slot.name : t('wfLoadHint'),
    }, slot === null
        ? h('span', { className: 'dsc-loadslot-empty' }, h('span', { className: 'dsc-loadslot-index' }, `${t('wfLoadSlotLabel')} ${index + 1}`), h('span', { className: 'dsc-loadslot-add' }, t('wfLoadAddMedia')))
        : slot.kind === 'video'
            ? h('video', { className: 'dsc-loadslot-media', src: slot.url, preload: 'metadata', muted: true })
            : slot.kind === 'audio'
                ? h('span', { className: 'dsc-loadslot-empty' }, '♪')
                : h('img', { className: 'dsc-loadslot-media', src: slot.url, alt: '', loading: 'lazy' }), slot !== null ? h('span', { className: 'dsc-loadslot-name' }, `${slot.name}${size}`) : null), h('button', {
        className: 'dsc-loadslot-x',
        disabled: props.busy,
        title: t('wfLoadRemoveSlot'),
        'aria-label': t('wfLoadRemoveSlot'),
        onClick: props.onRemove,
    }, '×'));
}
/** The load-area picker dialog: tab bar (全部/已导入/已生成) with a
 * paste/click upload zone on the right, and a masonry image grid below. */
function LoadPicker(props) {
    const [tab, setTab] = useState('all');
    const [type, setType] = useState('all');
    const hoverRef = useRef(false);
    const [uploadFlash, setUploadFlash] = useState(null);
    const [uploadError, setUploadError] = useState(null);
    const [scrollTo, setScrollTo] = useState(null);
    const cardRefs = useRef(new Map());
    const flashTimer = useRef(undefined);
    useEffect(() => () => {
        if (flashTimer.current !== undefined)
            window.clearTimeout(flashTimer.current);
    }, []);
    useEffect(() => {
        const onPaste = (event) => {
            if (!hoverRef.current)
                return;
            const file = event.clipboardData?.files?.[0];
            if (file === undefined)
                return;
            event.preventDefault();
            void handleUpload(file);
        };
        document.addEventListener('paste', onPaste);
        return () => document.removeEventListener('paste', onPaste);
    });
    /** Upload, then flash a confirmation and scroll the grid to the new file. */
    const handleUpload = async (file) => {
        setUploadError(null);
        try {
            const name = await props.onUpload(file);
            setScrollTo(name);
            setUploadFlash(`${props.t('wfUploadedToast')}：${name}`);
            if (flashTimer.current !== undefined)
                window.clearTimeout(flashTimer.current);
            flashTimer.current = window.setTimeout(() => setUploadFlash(null), 2500);
        }
        catch (cause) {
            // Show the failure inside the picker too: the overlay covers the
            // error line rendered by the load area behind it.
            setUploadError(cause instanceof Error ? cause.message : String(cause));
        }
    };
    // A run-parameter picker restricts the grid to the kind its loader node
    // accepts (an image reference cannot take a video). The load-area picker
    // leaves this undefined and keeps all media kinds.
    const allowedKinds = Array.isArray(props.allowedKinds) && props.allowedKinds.length > 0 ? props.allowedKinds : null;
    const allowedFiles = allowedKinds === null ? props.files : props.files.filter((file) => allowedKinds.includes(file.kind));
    const bySource = tab === 'all' ? allowedFiles : allowedFiles.filter((file) => file.source === tab);
    const filtered = type === 'all' ? bySource : bySource.filter((file) => file.kind === type);
    // After the refreshed file list renders, scroll the matching card into view.
    useEffect(() => {
        if (scrollTo === null)
            return;
        let found;
        for (const [key, el] of cardRefs.current) {
            if (key.endsWith(`:${scrollTo}`)) {
                found = el;
                break;
            }
        }
        if (found !== undefined) {
            found.scrollIntoView({ block: 'center', behavior: 'smooth' });
            setScrollTo(null);
        }
    }, [scrollTo, filtered]);
    // Distribute into 3 vertical columns (round-robin) — a masonry look that
    // scrolls reliably, unlike CSS multi-column which balances columns to the
    // container height and never overflows.
    const columns = [[], [], []];
    filtered.forEach((file, index) => { columns[index % 3].push(file); });
    const tabs = [
        { id: 'all', label: props.t('wfTabAll') },
        { id: 'imported', label: props.t('wfTabImported') },
        { id: 'generated', label: props.t('wfTabGenerated') },
    ];
    const typeOptions = [
        { id: 'all', label: props.t('wfTypeAll') },
        { id: 'image', label: props.t('uploadKind_image') },
        { id: 'video', label: props.t('uploadKind_video') },
        { id: 'audio', label: props.t('uploadKind_audio') },
    ];
    return h('div', { className: 'dsc-picker-overlay', onClick: props.onClose }, h('div', { className: 'dsc-picker', onClick: (event) => event.stopPropagation() }, h('div', { className: 'dsc-picker-head' }, h('span', { className: 'dsc-picker-title' }, props.title ?? props.t('wfPickMaterial')), h('button', {
        type: 'button',
        className: 'dsc-picker-close',
        'aria-label': props.t('close'),
        onClick: props.onClose,
    }, '✕')), h('div', { className: 'dsc-picker-bar' }, h('div', { className: 'dsc-picker-tabs' }, tabs.map((entry) => h('button', {
        key: entry.id,
        className: `dsc-picker-tab${tab === entry.id ? ' dsc-picker-tab--active' : ''}`,
        onClick: () => setTab(entry.id),
    }, entry.label))), h('label', {
        className: 'dsc-dropzone dsc-picker-upload',
        title: props.t('wfPasteHint'),
        onMouseEnter: () => { hoverRef.current = true; },
        onMouseLeave: () => { hoverRef.current = false; },
        onDragOver: (event) => event.preventDefault(),
        onDrop: (event) => {
            event.preventDefault();
            const file = event.dataTransfer?.files?.[0];
            if (file !== undefined)
                void handleUpload(file);
        },
    }, h('input', {
        type: 'file',
        accept: allowedKinds === null ? undefined : allowedKinds.map((kind) => `${kind}/*`).join(','),
        style: { display: 'none' },
        onChange: (event) => {
            const file = event.target.files?.[0];
            if (file !== undefined)
                void handleUpload(file);
            event.target.value = '';
        },
    }), props.t('wfPickerUpload')), allowedKinds === null ? h('select', {
        className: 'dsc-picker-type',
        value: type,
        onChange: (event) => setType(event.target.value),
    }, typeOptions.map((option) => h('option', { key: option.id, value: option.id }, option.label))) : null), uploadError !== null ? h('div', { className: 'dsc-picker-error' }, uploadError) : null, filtered.length === 0 && props.onClear === undefined
        ? h('div', { className: 'dsc-picker-empty' }, props.t('wfLoadNoFiles'))
        : h('div', { className: 'dsc-picker-grid' }, columns.map((column, columnIndex) => h('div', { key: columnIndex, className: 'dsc-picker-col' }, 
        // "空": clears the slot the picker was opened for, so a slot can be
        // emptied without deleting it.
        columnIndex === 0 && props.onClear !== undefined
            ? h('div', {
                className: `dsc-picker-card dsc-picker-card--none${props.current === null ? ' dsc-picker-card--active' : ''}`,
                role: 'button',
                tabIndex: 0,
                onClick: () => props.onClear?.(),
                onKeyDown: (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        props.onClear?.();
                    }
                },
                title: props.t('wfLoadNoneHint'),
            }, h('span', { className: 'dsc-picker-thumb dsc-picker-thumb--media' }, '∅'), h('span', { className: 'dsc-picker-name' }, props.t('wfLoadNone')))
            : null, 
        // A card is a div rather than a button: video/audio players are
        // interactive content and may not be nested inside a button, and
        // clicking their controls must not select the card.
        column.map((file) => h('div', {
            key: `${file.source}:${file.name}`,
            className: `dsc-picker-card${file.name === props.current ? ' dsc-picker-card--active' : ''}`,
            role: 'button',
            tabIndex: 0,
            onClick: () => { void props.onPick(file); },
            onKeyDown: (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    void props.onPick(file);
                }
            },
            title: file.name,
            ref: (el) => {
                if (el !== null)
                    cardRefs.current.set(`${file.source}:${file.name}`, el);
                else
                    cardRefs.current.delete(`${file.source}:${file.name}`);
            },
        }, file.kind === 'image'
            ? h('img', { className: 'dsc-picker-thumb', src: file.url, alt: '', loading: 'lazy' })
            : file.kind === 'video'
                ? h('video', {
                    className: 'dsc-picker-thumb dsc-picker-player',
                    src: file.url,
                    controls: true,
                    preload: 'metadata',
                    onClick: (event) => event.stopPropagation(),
                })
                : h('audio', {
                    className: 'dsc-picker-player dsc-picker-player--audio',
                    src: file.url,
                    controls: true,
                    preload: 'metadata',
                    onClick: (event) => event.stopPropagation(),
                }), 
        // On a video/audio card the player keeps its own clicks, so this
        // name row is the click target that picks the file — it is sized
        // accordingly.
        h('span', { className: 'dsc-picker-name' }, file.name), file.width !== undefined && file.height !== undefined
            ? h('span', { className: 'dsc-meta' }, `${file.width}×${file.height}`)
            : null))))), uploadFlash !== null ? h('div', { className: 'dsc-picker-toast' }, uploadFlash) : null));
}
/** Tag editor: preset classification chips (图生图 etc.) toggle on/off, plus
 * free-form custom tags added with Enter and removed by clicking. */
function TagEditor(props) {
    const [custom, setCustom] = useState('');
    const toggle = (tag) => {
        props.onChange(props.tags.includes(tag) ? props.tags.filter((entry) => entry !== tag) : [...props.tags, tag]);
    };
    const addCustom = () => {
        const tag = custom.trim();
        if (tag === '' || props.tags.includes(tag))
            return;
        props.onChange([...props.tags, tag]);
        setCustom('');
    };
    const customTags = props.tags.filter((tag) => !PRESET_TAGS.includes(tag));
    return h('div', { className: 'dsc-tag-editor' }, h('div', { className: 'dsc-tag-row' }, PRESET_TAGS.map((tag) => h('button', {
        key: tag,
        className: `dsc-tag-chip${props.tags.includes(tag) ? ' dsc-tag-chip--active' : ''}`,
        onClick: () => toggle(tag),
    }, tag))), customTags.length > 0
        ? h('div', { className: 'dsc-tag-row' }, customTags.map((tag) => h('button', {
            key: tag,
            className: 'dsc-tag-chip dsc-tag-chip--active',
            title: props.t('wfTagRemove'),
            onClick: () => toggle(tag),
        }, `✕ ${tag}`)))
        : null, h('input', {
        className: 'dsc-input dsc-input--sm dsc-tag-input',
        value: custom,
        placeholder: props.t('wfTagAdd'),
        onChange: (event) => setCustom(event.target.value),
        onKeyDown: (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                addCustom();
            }
        },
    }));
}
/**
 * The skill-pack editor for one workflow: attach/detach the pack, toggle the
 * run-time gate, and manage its files (SKILL.md plus references/ and scripts/).
 *
 * The pack is what `comfyui_workflow action: skill` hands the agent, so this
 * view is the only place its content is authored. Each file saves explicitly —
 * no autosave — because the model reads whatever is on disk the moment it asks.
 * SKILL.md is edited as a summary field plus a body: the `---` frontmatter that
 * carries the summary is composed on the host, never typed here.
 */
function SkillPackEditor(props) {
    const { t } = props;
    const [pack, setPack] = useState(null);
    const [enabled, setEnabled] = useState(props.workflow.skillDir !== undefined);
    const [active, setActive] = useState('SKILL.md');
    const [summary, setSummary] = useState('');
    const [text, setText] = useState('');
    const [dirty, setDirty] = useState(false);
    const [pendingOpen, setPendingOpen] = useState(null);
    const [creating, setCreating] = useState(null);
    const [creatingDir, setCreatingDir] = useState(null);
    const [presetDirs, setPresetDirs] = useState(SKILL_FALLBACK_DIRS);
    const [renaming, setRenaming] = useState(null);
    const [confirming, setConfirming] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [notice, setNotice] = useState(null);
    /** Load one file into the editor; SKILL.md arrives pre-split into summary + body. */
    const openFile = useCallback(async (path) => {
        // Images are shown, not edited: reading one as UTF-8 would only produce
        // garbage in the textarea.
        if (isSkillImage(path)) {
            setActive(path);
            setSummary('');
            setText('');
            setDirty(false);
            setError(null);
            return;
        }
        try {
            const data = await getJson(`/comfyui/workflows/skill?id=${encodeURIComponent(props.workflow.id)}&path=${encodeURIComponent(path)}`);
            if (data.ok !== true) {
                setError(data.error ?? t('skillReadFailed'));
                return;
            }
            setActive(path);
            if (path === 'SKILL.md') {
                setSummary(data.summary ?? '');
                setText(data.body ?? '');
            }
            else {
                setSummary('');
                setText(data.content ?? '');
            }
            setDirty(false);
            setError(null);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
    }, [props.workflow.id, t]);
    /** Re-read the pack listing, then the requested file. */
    const refresh = useCallback(async (path) => {
        try {
            const data = await getJson(`/comfyui/workflows/skill?id=${encodeURIComponent(props.workflow.id)}`);
            setEnabled(data.enabled === true);
            setPack(data.pack ?? null);
            if (Array.isArray(data.presetDirs) && data.presetDirs.length > 0)
                setPresetDirs(data.presetDirs);
            if (data.enabled === true)
                await openFile(path ?? 'SKILL.md');
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
    }, [props.workflow.id, openFile]);
    /** Re-read the pack listing and — only when nothing is unsaved — the file
     * currently open, so files added or replaced outside this panel (the agent
     * writing via comfyui_skill, or the file manager after `打开目录`) show up
     * without leaving and re-entering the view. */
    const refreshFiles = async () => {
        setBusy(true);
        setNotice(null);
        try {
            const data = await getJson(`/comfyui/workflows/skill?id=${encodeURIComponent(props.workflow.id)}`);
            setEnabled(data.enabled === true);
            setPack(data.pack ?? null);
            if (Array.isArray(data.presetDirs) && data.presetDirs.length > 0)
                setPresetDirs(data.presetDirs);
            setError(null);
            props.onChanged();
            if (data.enabled === true && !dirty)
                await openFile(active);
            setNotice(t('skillRefreshed'));
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
        finally {
            setBusy(false);
        }
    };
    useEffect(() => {
        void refresh();
    }, [refresh]);
    /** Every mutation goes through here so the listing and the flags stay in sync. */
    const mutate = async (body, after) => {
        setBusy(true);
        setNotice(null);
        try {
            const data = (await postJson('/comfyui/workflows/skill', { id: props.workflow.id, ...body }));
            if (data.ok !== true) {
                setError(data.error ?? t('skillFailed'));
                return false;
            }
            setEnabled(data.enabled === true);
            setPack(data.pack ?? null);
            setError(null);
            props.onChanged();
            if (after !== undefined && data.enabled === true)
                await openFile(after);
            return true;
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
            return false;
        }
        finally {
            setBusy(false);
        }
    };
    const saveFile = async () => {
        const body = { action: 'write', path: active, content: text };
        if (active === 'SKILL.md')
            body.summary = summary;
        const ok = await mutate(body);
        if (ok) {
            setDirty(false);
            setNotice(`${t('skillSaved')} ${active}`);
        }
        return ok;
    };
    /** Switching files with unsaved edits parks the request until the user decides. */
    const selectFile = (path) => {
        if (path === active)
            return;
        if (dirty) {
            setPendingOpen(path);
            return;
        }
        void openFile(path);
    };
    const createFile = async () => {
        if (creating === null)
            return;
        const name = creating.name.trim();
        if (name === '')
            return;
        const path = `${creating.bucket}/${name.includes('.') ? name : `${name}.md`}`;
        const ok = await mutate({ action: 'write', path, content: '' }, path);
        if (ok)
            setCreating(null);
    };
    /** Open the pack directory in the desktop file manager (on the machine
     * running DSH — the hint says so, and the path stays visible below). */
    const revealDir = async () => {
        setNotice(null);
        try {
            const data = (await postJson('/comfyui/workflows/skill/reveal', { id: props.workflow.id }));
            if (data.ok !== true) {
                setError(data.error ?? t('skillFailed'));
                return;
            }
            setError(null);
            setNotice(`${t('skillRevealed')} ${data.dir ?? ''}`);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
    };
    const createDir = async () => {
        if (creatingDir === null)
            return;
        const name = creatingDir.trim();
        if (name === '')
            return;
        const ok = await mutate({ action: 'mkdir', name });
        if (ok) {
            setCreatingDir(null);
            setNotice(`${t('skillDirCreated')} ${name}/`);
        }
    };
    const applyRename = async () => {
        if (renaming === null)
            return;
        const to = renaming.to.trim();
        if (to === '')
            return;
        const bucket = renaming.from.includes('/') ? `${renaming.from.split('/')[0] ?? ''}/` : '';
        const target = to.includes('/') ? to : `${bucket}${to}`;
        const ok = await mutate({ action: 'rename', path: renaming.from, to: target }, target);
        if (ok)
            setRenaming(null);
    };
    /** Import local files into the pack. The destination bucket comes from the
     * host (one extension rule, shared with the agent-facing listing), so the
     * panel only sends the name and the bytes. */
    const importFiles = async (files) => {
        if (files.length === 0)
            return;
        setBusy(true);
        setNotice(null);
        let imported = null;
        let failed = 0;
        for (const file of files) {
            try {
                const bytes = await file.arrayBuffer();
                const data = (await postRaw(`/comfyui/workflows/skill/import?id=${encodeURIComponent(props.workflow.id)}&name=${encodeURIComponent(file.name)}`, bytes));
                if (data.ok !== true) {
                    failed += 1;
                    setError(data.error ?? t('skillFailed'));
                    continue;
                }
                setPack(data.pack ?? null);
                imported = data.path ?? null;
            }
            catch (cause) {
                failed += 1;
                setError(cause instanceof Error ? cause.message : String(cause));
            }
        }
        setBusy(false);
        props.onChanged();
        if (imported !== null) {
            if (failed === 0) {
                setError(null);
                setNotice(`${t('skillImported')} ${imported}`);
            }
            await openFile(imported);
        }
    };
    const head = h('div', { className: 'dsc-view-head' }, h('button', { className: 'dsc-btn', onClick: props.onBack }, t('wfViewBack')), h('div', { className: 'dsc-wf-name', title: props.workflow.name }, `${t('skillTitle')} · ${props.workflow.name}`));
    if (!enabled) {
        return h('div', null, head, h('div', { className: 'dsc-hint' }, t('skillIntro')), error !== null ? h(ErrorNote, { t, message: error }) : null, h('div', { className: 'dsc-row' }, h('button', { className: 'dsc-btn', disabled: busy, onClick: () => void mutate({ action: 'enable' }, 'SKILL.md') }, t('skillEnable'))));
    }
    const files = pack?.files ?? [];
    // Directories come from disk, so a folder the user created by hand (or an
    // empty one they just added) shows up exactly like a preset would. The list
    // is unioned with the directories the file paths imply: a host that predates
    // the `dirs` field would otherwise hide every sub-directory it does report
    // files for.
    const impliedDirs = files
        .filter((file) => file.path.includes('/'))
        .map((file) => file.path.split('/')[0] ?? '')
        .filter((dir) => dir !== '');
    const packDirs = [...new Set([...(pack?.dirs ?? []), ...impliedDirs])].sort((a, b) => a.localeCompare(b));
    const buckets = [
        { label: '', items: files.filter((file) => !file.path.includes('/')) },
        ...packDirs.map((bucket) => ({
            label: bucket,
            items: files.filter((file) => file.path.startsWith(`${bucket}/`)),
        })),
    ];
    /** Where a new file may go: the pack's own directories first, then the
     * presets it has not used yet. */
    const targetDirs = [...packDirs, ...presetDirs.filter((dir) => !packDirs.includes(dir))];
    /** One row in the pack file list; clicking opens it for editing. */
    const fileButton = (file) => h('button', {
        key: file.path,
        className: `dsc-skill-file${file.path === active ? ' dsc-skill-file--active' : ''}`,
        onClick: () => selectFile(file.path),
    }, h('span', { className: 'dsc-skill-file-name' }, file.path.includes('/') ? file.path.split('/')[1] : file.path), h('span', { className: 'dsc-skill-file-size' }, formatBytes(file.size)));
    const fileList = h('div', {
        className: 'dsc-skill-files',
        onDragOver: (event) => event.preventDefault(),
        onDrop: (event) => {
            event.preventDefault();
            const dropped = Array.from(event.dataTransfer?.files ?? []);
            if (dropped.length > 0)
                void importFiles(dropped);
        },
    }, 
    // Both actions sit at the top of the column: below a long file list they
    // were easy to miss entirely.
    h('div', { className: 'dsc-skill-actions' }, h('label', { className: 'dsc-btn dsc-btn--sm', title: t('skillImportHint') }, t('skillImport'), h('input', {
        type: 'file',
        multiple: true,
        style: { display: 'none' },
        disabled: busy,
        onChange: (event) => {
            const picked = Array.from(event.target.files ?? []);
            event.target.value = '';
            if (picked.length > 0)
                void importFiles(picked);
        },
    })), creating === null
        ? h('button', {
            className: 'dsc-btn dsc-btn--sm',
            disabled: busy,
            onClick: () => { setCreatingDir(null); setCreating({ bucket: targetDirs[0] ?? 'references', name: '' }); },
        }, t('skillNewFile'))
        : null, creatingDir === null
        ? h('button', {
            className: 'dsc-btn dsc-btn--sm',
            disabled: busy,
            onClick: () => { setCreating(null); setCreatingDir(''); },
        }, t('skillNewDir'))
        : null, h('button', {
        className: 'dsc-btn dsc-btn--sm',
        disabled: busy,
        title: t('skillRevealHint'),
        onClick: () => void revealDir(),
    }, t('skillReveal')), h('button', {
        className: 'dsc-btn dsc-btn--sm',
        disabled: busy,
        title: t('skillRefreshHint'),
        onClick: () => void refreshFiles(),
    }, t('skillRefresh'))), creatingDir === null
        ? null
        : h('div', { className: 'dsc-skill-create' }, h('input', {
            className: 'dsc-input dsc-input--sm',
            value: creatingDir,
            placeholder: t('skillNewDirPlaceholder'),
            onChange: (event) => setCreatingDir(event.target.value),
            onKeyDown: (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    void createDir();
                }
            },
        }), h('div', { className: 'dsc-hint' }, t('skillNewDirHint', { presets: presetDirs.join(' / ') })), h('div', { className: 'dsc-row' }, h('button', { className: 'dsc-btn dsc-btn--sm', disabled: busy, onClick: () => void createDir() }, t('skillCreate')), h('button', { className: 'dsc-btn dsc-btn--sm', onClick: () => setCreatingDir(null) }, t('cancel')))), h('div', { className: 'dsc-skill-drop-hint' }, t('skillDropHint')), buckets.map((bucket) => bucket.items.length === 0 && bucket.label !== ''
        ? null
        : bucket.label === ''
            // Root files (SKILL.md and anything dropped at the top level) are
            // always visible; only directories fold, so a crowded pack can be
            // collapsed per folder.
            ? h('div', { key: '.', className: 'dsc-skill-bucket' }, bucket.items.map(fileButton))
            : h('details', { key: bucket.label, className: 'dsc-fold dsc-skill-fold', open: true }, h('summary', null, `${bucket.label}/`), h('div', { className: 'dsc-skill-bucket' }, bucket.items.map(fileButton)))), creating === null
        ? null
        : h('div', { className: 'dsc-skill-create' }, h('select', {
            className: 'dsc-input dsc-input--sm',
            value: creating.bucket,
            onChange: (event) => setCreating({ ...creating, bucket: event.target.value }),
        }, targetDirs.map((bucket) => h('option', { key: bucket, value: bucket }, `${bucket}/`))), h('input', {
            className: 'dsc-input dsc-input--sm',
            value: creating.name,
            placeholder: t('skillNewPlaceholder'),
            onChange: (event) => setCreating({ ...creating, name: event.target.value }),
            onKeyDown: (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    void createFile();
                }
            },
        }), h('div', { className: 'dsc-row' }, h('button', { className: 'dsc-btn dsc-btn--sm', disabled: busy, onClick: () => void createFile() }, t('skillCreate')), h('button', { className: 'dsc-btn dsc-btn--sm', onClick: () => setCreating(null) }, t('cancel')))));
    const editor = h('div', { className: 'dsc-skill-main' }, h('div', { className: 'dsc-skill-editor-head' }, h('span', { className: 'dsc-skill-path' }, active), dirty ? h('span', { className: 'dsc-badge dsc-badge--warn' }, t('skillDirty')) : null), active === 'SKILL.md'
        ? h('div', { className: 'dsc-field' }, h('label', null, t('skillSummary')), h('input', {
            className: 'dsc-input',
            value: summary,
            placeholder: t('skillSummaryPlaceholder'),
            onChange: (event) => { setSummary(event.target.value); setDirty(true); },
        }), h('div', { className: 'dsc-hint' }, t('skillSummaryHint')))
        : null, isSkillImage(active)
        ? h('div', { className: 'dsc-skill-preview' }, h(SkillImage, {
            workflowId: props.workflow.id,
            path: active,
        }), h('div', { className: 'dsc-hint' }, t('skillImageHint')))
        : h('textarea', {
            className: 'dsc-textarea dsc-textarea--skill',
            value: text,
            spellCheck: false,
            onChange: (event) => { setText(event.target.value); setDirty(true); },
            onKeyDown: (event) => {
                // Tab indents instead of leaving the field: these files hold scripts.
                if (event.key !== 'Tab')
                    return;
                event.preventDefault();
                const area = event.target;
                const start = area.selectionStart;
                const end = area.selectionEnd;
                setText(`${text.slice(0, start)}  ${text.slice(end)}`);
                setDirty(true);
                window.requestAnimationFrame(() => {
                    area.selectionStart = start + 2;
                    area.selectionEnd = start + 2;
                });
            },
        }), h('div', { className: 'dsc-row' }, isSkillImage(active)
        ? null
        : h('button', { className: 'dsc-btn', disabled: busy || !dirty, onClick: () => void saveFile() }, t('skillSave')), active !== 'SKILL.md'
        ? h('button', { className: 'dsc-btn', disabled: busy, onClick: () => setRenaming({ from: active, to: active.includes('/') ? active.split('/')[1] ?? '' : active }) }, t('skillRename'))
        : null, active !== 'SKILL.md'
        ? h('button', { className: 'dsc-btn', disabled: busy, onClick: () => setConfirming(active) }, t('skillDeleteFile'))
        : null), confirming !== null && confirming !== '*pack*'
        ? h('div', { className: 'dsc-dialog dsc-dialog--danger' }, h('div', { className: 'dsc-dialog-head dsc-danger-text' }, `${t('skillDeleteConfirm')} ${confirming}`), h('div', { className: 'dsc-row' }, h('button', {
            className: 'dsc-btn dsc-btn--danger',
            disabled: busy,
            onClick: () => {
                const target = confirming;
                setConfirming(null);
                void mutate({ action: 'delete', path: target }, 'SKILL.md');
            },
        }, t('confirmDelete')), h('button', { className: 'dsc-btn', onClick: () => setConfirming(null) }, t('cancel'))))
        : null, renaming !== null
        ? h('div', { className: 'dsc-skill-create' }, h('input', {
            className: 'dsc-input dsc-input--sm',
            value: renaming.to,
            onChange: (event) => setRenaming({ ...renaming, to: event.target.value }),
        }), h('div', { className: 'dsc-row' }, h('button', { className: 'dsc-btn dsc-btn--sm', disabled: busy, onClick: () => void applyRename() }, t('skillRename')), h('button', { className: 'dsc-btn dsc-btn--sm', onClick: () => setRenaming(null) }, t('cancel'))))
        : null);
    return h('div', null, head, h('div', { className: 'dsc-row dsc-skill-flags' }, h('label', { className: 'dsc-check' }, h('input', {
        type: 'checkbox',
        checked: pack?.required === true,
        disabled: busy,
        onChange: (event) => void mutate({ action: 'require', required: event.target.checked }),
    }), t('skillRequired'))), pack !== null ? h('div', { className: 'dsc-skill-dir', title: pack.dir }, `${t('skillDir')}: ${pack.dir}`) : null, pendingOpen !== null
        ? h('div', { className: 'dsc-dialog' }, h('div', { className: 'dsc-dialog-head' }, t('skillDirtyPrompt')), h('div', { className: 'dsc-row' }, h('button', {
            className: 'dsc-btn',
            disabled: busy,
            onClick: () => {
                const target = pendingOpen;
                setPendingOpen(null);
                void saveFile().then((ok) => { if (ok)
                    void openFile(target); });
            },
        }, t('skillSaveAndSwitch')), h('button', {
            className: 'dsc-btn',
            onClick: () => {
                const target = pendingOpen;
                setPendingOpen(null);
                setDirty(false);
                void openFile(target);
            },
        }, t('skillDiscard')), h('button', { className: 'dsc-btn', onClick: () => setPendingOpen(null) }, t('cancel'))))
        : null, notice !== null ? h('div', { className: 'dsc-ok' }, notice) : null, error !== null ? h(ErrorNote, { t, message: error }) : null, h('div', { className: 'dsc-skill' }, fileList, editor), 
    // Both confirmations render next to the button that opened them: a dialog
    // pinned to the top of the view reads as "the page jumped", not as a
    // question, and destroying a pack is unrecoverable.
    h('div', { className: 'dsc-skill-footer' }, h('div', { className: 'dsc-row' }, h('button', { className: 'dsc-btn', disabled: busy, onClick: () => void mutate({ action: 'disable' }).then(() => props.onBack()) }, t('skillDetach')), h('button', { className: 'dsc-btn dsc-btn--danger', disabled: busy, onClick: () => setConfirming('*pack*') }, t('skillDestroy'))), confirming === '*pack*'
        ? h('div', { className: 'dsc-dialog dsc-dialog--danger' }, h('div', { className: 'dsc-dialog-head dsc-danger-text' }, t('skillDestroyConfirm', { count: pack?.files.length ?? 0 })), h('div', { className: 'dsc-row' }, h('button', {
            className: 'dsc-btn dsc-btn--danger',
            disabled: busy,
            onClick: () => {
                setConfirming(null);
                void mutate({ action: 'destroy' }).then(() => props.onBack());
            },
        }, t('skillDestroyConfirmButton')), h('button', { className: 'dsc-btn', onClick: () => setConfirming(null) }, t('cancel'))))
        : null));
}
/** Small node graph glyph used by the canvas-workflow rows. */
function GraphGlyph() {
    return h('svg', {
        viewBox: '0 0 24 24', width: '1em', height: '1em', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, style: { flex: 'none' },
    }, h('circle', { cx: 5, cy: 6, r: 2 }), h('circle', { cx: 19, cy: 6, r: 2 }), h('circle', { cx: 12, cy: 18, r: 2 }), h('path', { d: 'M7 6.6 10.6 16M17 6.6 13.4 16M7 6h10' }));
}
/** True when the run-value map carries an explicit override for this parameter. */
function hasOverride(values, name) {
    return values !== null && values !== undefined
        && Object.prototype.hasOwnProperty.call(values, name)
        && values[name] !== undefined;
}
/** Split a workflow's parameters into the groups rendered by the run panel. */
function groupRunParameters(parameters) {
    const groups = { uploads: [], imageUploads: [], videoUploads: [], audioUploads: [], texts: [], options: [], numbers: [], booleans: [], other: [] };
    for (const param of parameters ?? []) {
        if (param.upload === 'image') {
            groups.uploads.push(param);
            groups.imageUploads.push(param);
            continue;
        }
        if (param.upload === 'video') {
            groups.uploads.push(param);
            groups.videoUploads.push(param);
            continue;
        }
        if (param.upload === 'audio') {
            groups.uploads.push(param);
            groups.audioUploads.push(param);
            continue;
        }
        if (param.upload !== undefined) {
            groups.other.push(param);
            continue;
        }
        if (param.type === 'string' && Array.isArray(param.options) && param.options.length > 0) {
            groups.options.push(param);
            continue;
        }
        if (param.type === 'string') {
            groups.texts.push(param);
            continue;
        }
        if (param.type === 'number') {
            groups.numbers.push(param);
            continue;
        }
        if (param.type === 'boolean') {
            groups.booleans.push(param);
            continue;
        }
        groups.other.push(param);
    }
    return groups;
}
/** Replicate the Host's load-area → upload-parameter assignment for display/preflight. */
function resolveUploadSources(parameters, values, slots) {
    const queues = { image: [], video: [], audio: [] };
    for (const slot of slots ?? []) {
        if (slot !== null && slot !== undefined && typeof slot.name === 'string' && slot.name !== ''
            && (slot.kind === 'image' || slot.kind === 'video' || slot.kind === 'audio'))
            queues[slot.kind].push(slot);
    }
    const sources = new Map();
    for (const param of parameters ?? []) {
        const kind = param.upload;
        if (kind !== 'image' && kind !== 'video' && kind !== 'audio')
            continue;
        if (hasOverride(values, param.name)) {
            sources.set(param.name, { value: values[param.name], source: 'explicit' });
            continue;
        }
        // An audio parameter may also take a video slot: ComfyUI's LoadAudio
        // accepts a video container and pulls its audio track.
        const next = queues[kind].shift() ?? (kind === 'audio' ? queues.video.shift() : undefined);
        if (next !== undefined) {
            sources.set(param.name, { value: next.name, source: 'load', slot: next });
            continue;
        }
        if (typeof param.default === 'string' && param.default !== '') {
            sources.set(param.name, { value: param.default, source: 'default' });
            continue;
        }
        sources.set(param.name, { value: '', source: 'none' });
    }
    return sources;
}
/** Unique <Picture N> / <Audio N> / <Video N> references in a prompt. */
function promptRefsOf(text) {
    if (typeof text !== 'string')
        return [];
    const refs = [];
    const seen = new Set();
    const pattern = /<\s*(Picture|Audio|Video)\s+(\d+)\s*>/gi;
    let match;
    while ((match = pattern.exec(text)) !== null) {
        const raw = `<${match[1]} ${match[2]}>`;
        if (seen.has(raw))
            continue;
        seen.add(raw);
        refs.push({ kind: match[1].toLowerCase(), index: Number(match[2]), raw });
    }
    return refs;
}
/**
 * Client-side preflight: checks the effective material sources and the basic
 * value constraints the Host will also enforce. Model availability is not
 * checked here — that needs an object_info round-trip on the Host.
 */
function buildRunPreflight(workflow, values, slots, t) {
    const parameters = workflow.parameters ?? [];
    const groups = groupRunParameters(parameters);
    const sources = resolveUploadSources(parameters, values, slots);
    const issues = [];
    let uploadsReady = 0;
    let resolvedDefaults = 0;
    for (const param of groups.uploads) {
        const entry = sources.get(param.name);
        const label = param.label || param.name;
        if (entry === undefined || entry.source === 'none' || entry.value === undefined || entry.value === '') {
            issues.push({ severity: 'error', message: t('wfPreflightMissingMedia', { label }) });
            continue;
        }
        if (entry.source === 'default' && Array.isArray(param.options) && param.options.length > 0 && !param.options.includes(entry.value)) {
            issues.push({ severity: 'error', message: t('wfPreflightInvalidDefault', { label, value: String(entry.value) }) });
        }
        else {
            uploadsReady += 1;
        }
        if (entry.source !== 'default' && typeof param.default === 'string' && param.default !== ''
            && Array.isArray(param.options) && param.options.length > 0 && !param.options.includes(param.default))
            resolvedDefaults += 1;
    }
    const pictureCount = groups.imageUploads.length;
    const audioCount = groups.audioUploads.length;
    const videoCount = groups.videoUploads.length;
    let promptsReady = 0;
    for (const param of groups.texts) {
        const label = param.label || param.name;
        const effective = hasOverride(values, param.name) ? values[param.name] : param.default;
        if (typeof effective !== 'string' || effective.trim() === '') {
            issues.push({ severity: 'warn', message: t('wfPreflightEmptyPrompt', { label }) });
            continue;
        }
        promptsReady += 1;
        for (const ref of promptRefsOf(effective)) {
            const expected = ref.kind === 'picture' ? pictureCount : ref.kind === 'audio' ? audioCount : videoCount;
            if (ref.index > expected)
                issues.push({ severity: 'warn', message: t('wfPreflightMissingRef', { label, ref: ref.raw }) });
        }
    }
    let paramsReady = 0;
    const paramsTotal = groups.options.length + groups.numbers.length + groups.booleans.length;
    for (const param of groups.options) {
        const label = param.label || param.name;
        const effective = hasOverride(values, param.name) ? values[param.name] : param.default;
        if (!param.options.includes(effective))
            issues.push({ severity: 'warn', message: t('wfPreflightInvalidOption', { label, value: String(effective) }) });
        else
            paramsReady += 1;
    }
    for (const param of groups.numbers) {
        const label = param.label || param.name;
        const explicit = hasOverride(values, param.name);
        if (param.random === true && !explicit) {
            paramsReady += 1;
            continue;
        }
        const effective = explicit ? values[param.name] : param.default;
        if (typeof effective !== 'number' || !Number.isFinite(effective)) {
            issues.push({ severity: 'warn', message: t('wfPreflightInvalidNumber', { label }) });
            continue;
        }
        if ((param.min !== undefined && effective < param.min) || (param.max !== undefined && effective > param.max)) {
            issues.push({ severity: 'warn', message: t('wfPreflightOutOfRange', { label }) });
            continue;
        }
        paramsReady += 1;
    }
    for (const param of groups.booleans) {
        const label = param.label || param.name;
        const effective = hasOverride(values, param.name) ? values[param.name] : param.default;
        if (typeof effective !== 'boolean')
            issues.push({ severity: 'warn', message: t('wfPreflightInvalidBoolean', { label }) });
        else
            paramsReady += 1;
    }
    return { issues, sources, groups, uploadsReady, uploadsTotal: groups.uploads.length, promptsReady, promptsTotal: groups.texts.length, paramsReady, paramsTotal, resolvedDefaults };
}
/** Latest asset whose workflowName matches, or undefined. */
function latestAssetOf(assets, workflowName) {
    let latest;
    let latestTime = -Infinity;
    for (const asset of assets ?? []) {
        if (asset === null || asset === undefined || asset.workflowName !== workflowName)
            continue;
        const parsed = Date.parse(asset.ts ?? '');
        const time = Number.isFinite(parsed) ? parsed : 0;
        if (latest === undefined || time > latestTime) {
            latest = asset;
            latestTime = time;
        }
    }
    return latest;
}
/** Numeric input that keeps an in-progress decimal ("1.") while typing. */
function RunNumberField(props) {
    const [draft, setDraft] = useState(props.value === undefined || props.value === null ? '' : String(props.value));
    useEffect(() => {
        const next = props.value === undefined || props.value === null ? '' : String(props.value);
        setDraft((prev) => {
            if (prev === next)
                return prev;
            if (prev !== '' && Number(prev) === props.value)
                return prev;
            return next;
        });
    }, [props.value]);
    return h('input', {
        id: props.id,
        className: 'dsc-input dsc-wshop-number',
        type: 'number',
        value: draft,
        disabled: props.disabled === true,
        placeholder: props.placeholder ?? '',
        min: props.param.min,
        max: props.param.max,
        step: props.param.numberKind === 'int' ? 1 : (typeof props.param.step === 'number' ? props.param.step : 'any'),
        onChange: (event) => {
            const text = event.target.value;
            setDraft(text);
            if (text.trim() === '') {
                props.onChange(undefined);
                return;
            }
            const number = Number(text);
            if (Number.isFinite(number))
                props.onChange(number);
        },
    });
}
/** Shared breadcrumb/topbar used by the detail and the empty state. */
function WorkshopTopbar(props) {
    return h('div', { className: 'dsc-wshop-topbar' }, h('button', {
        type: 'button',
        className: 'dsc-wshop-library-toggle',
        onClick: props.onOpenLibrary,
        title: props.t('wfLibraryTitle'),
        'aria-label': props.t('wfLibraryTitle'),
    }, '☰ ', props.t('wfLibraryTitle')), h('span', { className: 'dsc-wshop-breadcrumb' }, props.name !== undefined && props.name !== null ? `${props.t('tabWorkflows')} / ${props.name}` : props.t('tabWorkflows')));
}
/** Left pane of the workflow workshop: searchable library + canvas list. */
function WorkflowLibrary(props) {
    const { t, apiWorkflows, canvasWorkflows, canvasLoading, canvasError, assets, selectedId, search, onSearch, statusFilter, onStatusFilter, tagFilter, onTagFilter, onNew, onImportFile, onRefresh, onExportPresets, onImportPresets, onSelectApi, onOpenCanvas, onViewCanvas, onCloseLibrary, busy } = props;
    const workflows = apiWorkflows ?? [];
    const canvases = canvasWorkflows ?? [];
    const totalCount = workflows.length + canvases.length;
    const extractedCount = canvases.filter((workflow) => workflow.extracted).length;
    const needsCount = canvases.length - extractedCount;
    const tagCounts = new Map();
    for (const workflow of workflows) {
        for (const tag of workflow.tags ?? [])
            tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
    const visibleTags = [...tagCounts.entries()].sort((a, b) => {
        const pa = PRESET_TAGS.indexOf(a[0]);
        const pb = PRESET_TAGS.indexOf(b[0]);
        if (pa !== -1 && pb !== -1)
            return pa - pb;
        if (pa !== -1)
            return -1;
        if (pb !== -1)
            return 1;
        return b[1] - a[1];
    }).map(([tag]) => tag);
    const query = search.trim().toLowerCase();
    const visibleApi = workflows.filter((workflow) => {
        if (statusFilter !== 'all' && statusFilter !== 'runnable')
            return false;
        if (tagFilter !== null && !(workflow.tags ?? []).includes(tagFilter))
            return false;
        if (query === '')
            return true;
        const haystack = [
            workflow.name ?? '',
            workflow.description ?? '',
            ...(workflow.tags ?? []),
            ...((workflow.parameters ?? []).flatMap((param) => [param.name ?? '', param.label ?? ''])),
        ].join(' ').toLowerCase();
        return haystack.includes(query);
    });
    // Tag filtering only applies to API workflows; canvas files carry no tags.
    const visibleCanvas = tagFilter !== null ? [] : canvases.filter((workflow) => {
        if (statusFilter === 'runnable')
            return false;
        if (statusFilter === 'needs' && workflow.extracted)
            return false;
        if (statusFilter === 'extracted' && !workflow.extracted)
            return false;
        return query === '' || workflow.name.toLowerCase().includes(query);
    });
    const showCanvasSection = tagFilter === null && statusFilter !== 'runnable'
        && (canvasLoading || canvasError !== null || canvases.length === 0 || visibleCanvas.length > 0);
    const nothingToShow = visibleApi.length === 0 && visibleCanvas.length === 0 && !canvasLoading && canvasError === null;
    const showNoMatch = nothingToShow && !showCanvasSection && workflows.length + canvases.length > 0;
    const filters = [
        { key: 'all', label: t('wfFilterAll'), count: totalCount },
        { key: 'runnable', label: t('wfFilterRunnable'), count: workflows.length },
        { key: 'extracted', label: t('wfFilterExtracted'), count: extractedCount },
        { key: 'needs', label: t('wfFilterNeeds'), count: needsCount },
    ];
    const renderApi = (workflow) => {
        const latest = latestAssetOf(assets, workflow.name);
        const first = latest?.media?.[0];
        const thumb = first?.url !== undefined && first.kind === 'image'
            ? h('img', { src: first.url, alt: '', loading: 'lazy' })
            : first?.url !== undefined && first.kind === 'video'
                ? h('video', { src: first.url, preload: 'metadata', muted: true, playsInline: true })
                : h('span', { className: 'dsc-wshop-thumb-glyph' }, first?.kind === 'audio' ? '♪' : h(ComfyUIIcon));
        return h('button', {
            key: workflow.id,
            type: 'button',
            className: `dsc-wshop-api${workflow.id === selectedId ? ' dsc-wshop-api--active' : ''}`,
            onClick: () => onSelectApi(workflow.id),
            title: workflow.name,
        }, h('span', { className: 'dsc-wshop-thumb' }, thumb), h('span', { className: 'dsc-wshop-api-copy' }, h('span', { className: 'dsc-wshop-api-name' }, workflow.name), workflow.description !== undefined && workflow.description !== '' ? h('span', { className: 'dsc-wshop-api-desc' }, workflow.description) : null, h('span', { className: 'dsc-wshop-badges' }, h('span', { className: 'dsc-badge dsc-badge--ok' }, t('wfFilterRunnable')), ...(workflow.tags ?? []).map((tag) => h('span', { key: tag, className: 'dsc-tag-chip dsc-tag-chip--mini' }, tag)), workflow.skillDir !== undefined
            ? h('span', { className: 'dsc-badge dsc-badge--ok', title: t('skillBadgeHint') }, workflow.requireSkill === true ? t('skillBadgeRequired') : t('skillBadge'))
            : null)));
    };
    const renderCanvas = (workflow) => {
        const meta = workflow.extracted
            ? `${t('wfExtracted')} ${workflow.derived.length}`
            : `${t('wfNotExtracted')} · ${t('wfCanvasAnalyzeHint')}`;
        const detail = workflow.modified !== undefined
            ? `${formatBytes(workflow.size)} · ${formatTs(new Date(workflow.modified).toISOString())}`
            : formatBytes(workflow.size);
        return h('div', { key: workflow.name, className: 'dsc-wshop-canvas' }, h('button', {
            type: 'button',
            className: 'dsc-wshop-canvas-main',
            onClick: () => onOpenCanvas(workflow),
            title: detail,
        }, h('span', { className: 'dsc-wshop-canvas-glyph' }, h(GraphGlyph)), h('span', { className: 'dsc-wshop-canvas-copy' }, h('span', { className: 'dsc-wshop-canvas-name' }, workflow.name), h('span', { className: 'dsc-wshop-canvas-meta' }, meta)), h('span', { className: workflow.extracted ? 'dsc-badge dsc-badge--ok' : 'dsc-badge dsc-badge--warn' }, workflow.extracted ? t('wfExtracted') : t('wfCanvasNeeds'))), h('button', {
            type: 'button',
            className: 'dsc-wshop-canvas-view',
            onClick: () => onViewCanvas(workflow.name),
            title: t('wfView'),
        }, t('wfView')));
    };
    return h('aside', { className: 'dsc-wshop-library', 'aria-label': t('wfLibraryTitle') }, h('div', { className: 'dsc-wshop-lib-head' }, h('span', { className: 'dsc-wshop-lib-title' }, t('wfLibraryTitle')), h('span', { className: 'dsc-wshop-count' }, String(totalCount)), h('div', { className: 'dsc-wshop-lib-actions' }, h('button', {
        type: 'button',
        className: 'dsc-wshop-tool',
        disabled: busy,
        onClick: onNew,
        title: t('wfAdd'),
    }, t('wfNewShort')), h('label', {
        className: 'dsc-wshop-tool',
        title: t('wfImportFile'),
    }, t('wfImportFile'), h('input', {
        type: 'file',
        accept: '.json,application/json',
        style: { display: 'none' },
        disabled: busy,
        onChange: (event) => {
            const file = event.target.files?.[0];
            if (file !== undefined)
                onImportFile(file);
            event.target.value = '';
        },
    })), h('button', {
        type: 'button',
        className: 'dsc-wshop-tool',
        disabled: busy,
        onClick: onRefresh,
        title: t('wfRefresh'),
    }, t('wfRefresh')), h('button', {
        type: 'button',
        className: 'dsc-wshop-library-close',
        onClick: onCloseLibrary,
        title: t('close'),
        'aria-label': t('close'),
    }, '✕'))), h('div', { className: 'dsc-wshop-search' }, h('span', { 'aria-hidden': true }, '⌕'), h('input', {
        type: 'search',
        value: search,
        placeholder: t('wfSearchPlaceholder'),
        'aria-label': t('wfSearchPlaceholder'),
        onChange: (event) => onSearch(event.target.value),
        autoComplete: 'off',
    })), h('div', { className: 'dsc-wshop-filters', role: 'group', 'aria-label': t('wfFiltersLabel') }, filters.map((filter) => h('button', {
        key: filter.key,
        type: 'button',
        className: `dsc-chip${statusFilter === filter.key ? ' dsc-chip--active' : ''}`,
        onClick: () => onStatusFilter(filter.key),
    }, filter.label, h('span', null, String(filter.count))))), visibleTags.length > 0
        ? h('select', {
            className: 'dsc-input dsc-input--inline dsc-wshop-tag-filter',
            value: tagFilter ?? '',
            title: t('wfTags'),
            'aria-label': t('wfTags'),
            onChange: (event) => onTagFilter(event.target.value === '' ? null : event.target.value),
        }, h('option', { value: '' }, `${t('wfTagAll')} (${workflows.length})`), visibleTags.map((tag) => h('option', { key: tag, value: tag }, `${tag} (${tagCounts.get(tag) ?? 0})`)))
        : null, h('div', { className: 'dsc-wshop-lib-scroll' }, visibleApi.length > 0
        ? h('div', { className: 'dsc-wshop-section' }, h('div', { className: 'dsc-wshop-section-head' }, h('span', { className: 'dsc-wshop-section-title' }, t('wfRunSectionTitle')), h('span', { className: 'dsc-wshop-line' }), h('span', { className: 'dsc-wshop-section-count' }, String(visibleApi.length))), h('div', { className: 'dsc-wshop-api-list' }, visibleApi.map(renderApi)))
        : null, showCanvasSection
        ? h('div', { className: 'dsc-wshop-section' }, h('div', { className: 'dsc-wshop-section-head' }, h('span', { className: 'dsc-wshop-section-title' }, t('wfCanvasSection')), h('span', { className: 'dsc-wshop-line' }), needsCount > 0
            ? h('span', { className: 'dsc-badge dsc-badge--warn' }, t('wfCanvasNeedsCount', { n: needsCount }))
            : h('span', { className: 'dsc-wshop-section-count' }, String(canvases.length))), canvasLoading
            ? h('div', { className: 'dsc-meta' }, '…')
            : canvasError !== null
                ? h(ErrorNote, { t, message: canvasError })
                : canvases.length === 0
                    ? h('div', { className: 'dsc-wshop-lib-hint' }, t('wfComfyuiEmpty'))
                    : h('div', { className: 'dsc-wshop-canvas-list' }, visibleCanvas.map(renderCanvas)))
        : null, showNoMatch ? h('div', { className: 'dsc-wshop-empty-filter' }, t('wfNoMatches')) : null), h('details', { className: 'dsc-wshop-presets' }, h('summary', null, t('wfPresets')), h('div', { className: 'dsc-wshop-preset-actions' }, h('button', {
        type: 'button',
        className: 'dsc-wshop-tool',
        disabled: busy,
        onClick: onExportPresets,
    }, t('exportPresets')), h('button', {
        type: 'button',
        className: 'dsc-wshop-tool',
        disabled: busy,
        onClick: onImportPresets,
    }, t('importPresets')))));
}
/** Right pane of the workflow workshop: the selected workflow's run form. */
function WorkflowRunPanel(props) {
    const { t, workflow, recentAsset, loadInfo, loadAreaVersion, onLoadInfoChange, onRefreshLoadArea, onRun, onEdit, onSkill, onDelete, deleting, onDeleteChoice, onCancelDelete, busy, error, notice, onNotice, onOpenAssets, onOpenQueue, onOpenLibrary, onViewCanvas, onPreview } = props;
    const [runValues, setRunValues] = useState({});
    const [pickerParam, setPickerParam] = useState(null);
    const preflight = buildRunPreflight(workflow, runValues, loadInfo?.slots ?? [], t);
    const groups = preflight.groups;
    const files = loadInfo?.files ?? [];
    const fileByName = new Map(files.map((file) => [file.name, file]));
    const hasIssues = preflight.issues.length > 0;
    const setRunValue = (name, value) => {
        setRunValues((prev) => {
            const next = { ...prev };
            if (value === undefined)
                delete next[name];
            else
                next[name] = value;
            return next;
        });
    };
    const copyWorkflowName = () => {
        void copyText(workflow.name).then((ok) => {
            if (ok)
                onNotice?.(`${t('wfNameCopied')}：${workflow.name}`);
        });
    };
    const uploadFile = async (file) => {
        const name = await uploadDedup(file);
        const sizeText = await recordMediaSize(file, name);
        await onRefreshLoadArea?.();
        onNotice?.(`${t('wfUploaded')}：${name}${sizeText !== undefined ? `（${sizeText}）` : ''}`);
        return name;
    };
    const runNow = () => {
        if (busy)
            return;
        onRun(workflow.id, runValues);
    };
    const pickerSource = pickerParam === null ? undefined : preflight.sources.get(pickerParam.name);
    const pickerCurrent = pickerParam === null
        ? null
        : (pickerSource !== undefined && pickerSource.value !== '' && pickerSource.value !== undefined
            ? pickerSource.value
            : (typeof pickerParam.default === 'string' && pickerParam.default !== '' ? pickerParam.default : null));
    const uploadsWithOrdinals = [];
    const kindCounters = { image: 0, video: 0, audio: 0 };
    for (const param of groups.uploads) {
        kindCounters[param.upload] += 1;
        uploadsWithOrdinals.push({ param, ordinal: kindCounters[param.upload] });
    }
    const renderUpload = ({ param, ordinal }) => {
        const entry = preflight.sources.get(param.name) ?? { value: '', source: 'none' };
        const file = entry.value !== '' && entry.value !== undefined ? fileByName.get(String(entry.value)) : undefined;
        const invalidDefault = entry.source === 'default' && Array.isArray(param.options) && param.options.length > 0 && !param.options.includes(entry.value);
        const sourceKey = entry.source === 'explicit' ? t('wfRefSourceExplicit') : entry.source === 'load' ? t('wfRefSourceLoad') : entry.source === 'default' ? t('wfRefSourceDefault') : t('wfRefSourceNone');
        const role = param.upload === 'image' ? t('wfRefImage', { n: ordinal }) : param.upload === 'video' ? t('wfRefVideo', { n: ordinal }) : t('wfRefAudio', { n: ordinal });
        const badgeClass = entry.source === 'explicit' ? 'dsc-badge dsc-badge--info' : entry.source === 'load' ? 'dsc-badge dsc-badge--ok' : entry.source === 'none' || invalidDefault ? 'dsc-badge dsc-badge--warn' : 'dsc-badge';
        const media = file?.url !== undefined && param.upload === 'image'
            ? h('img', { src: file.url, alt: '', loading: 'lazy' })
            : file?.url !== undefined && param.upload === 'video'
                ? h('video', { src: file.url, preload: 'metadata', muted: true, playsInline: true })
                : h('span', { className: 'dsc-wshop-upload-placeholder' }, param.upload === 'image' ? t('uploadKind_image') : param.upload === 'video' ? t('uploadKind_video') : t('uploadKind_audio'));
        let fallback = null;
        if (entry.source === 'explicit') {
            const without = { ...runValues };
            delete without[param.name];
            fallback = resolveUploadSources(workflow.parameters ?? [], without, loadInfo?.slots ?? []).get(param.name) ?? null;
        }
        const fallbackLabel = fallback === null ? null : fallback.source === 'load' ? t('wfRefUseLoad') : fallback.source === 'default' ? t('wfRefUseDefault') : null;
        return h('div', { key: param.id, className: 'dsc-wshop-upload' }, h('div', { className: 'dsc-wshop-upload-media' }, media), h('div', { className: 'dsc-wshop-upload-info' }, h('div', { className: 'dsc-wshop-upload-role' }, `${role} · ${param.name}`), h('div', { className: 'dsc-wshop-upload-name', title: entry.value !== '' ? String(entry.value) : undefined }, entry.value !== '' && entry.value !== undefined ? String(entry.value) : t('wfRefEmpty')), h('div', { className: 'dsc-wshop-upload-foot' }, h('span', { className: badgeClass }, sourceKey), file?.width !== undefined && file?.height !== undefined ? h('span', { className: 'dsc-meta' }, `${file.width} × ${file.height}`) : null, h('button', {
            type: 'button',
            className: 'dsc-btn dsc-btn--sm',
            onClick: () => setPickerParam(param),
        }, t('wfRefReplace'))), fallbackLabel !== null
            ? h('button', { type: 'button', className: 'dsc-wshop-link dsc-wshop-upload-fallback', onClick: () => setRunValue(param.name, undefined) }, fallbackLabel)
            : null, invalidDefault ? h('div', { className: 'dsc-wshop-upload-warning' }, t('wfRefDefaultMissing')) : null));
    };
    const renderTextField = (param) => {
        const explicit = hasOverride(runValues, param.name);
        const effective = explicit ? runValues[param.name] : param.default;
        const text = typeof effective === 'string' ? effective : String(effective ?? '');
        const refs = promptRefsOf(text);
        return h('div', { key: param.id, className: 'dsc-wshop-prompt-field' }, h('div', { className: 'dsc-wshop-field-head' }, h('label', null, param.label || param.name), explicit ? h('span', { className: 'dsc-badge' }, t('wfPromptOverride')) : null, explicit
            ? h('button', { type: 'button', className: 'dsc-wshop-link', onClick: () => setRunValue(param.name, undefined) }, t('wfRunReset'))
            : null), h('textarea', {
            className: 'dsc-textarea dsc-wshop-prompt-input',
            value: text,
            spellCheck: false,
            onChange: (event) => setRunValue(param.name, event.target.value),
        }), h('div', { className: 'dsc-wshop-prompt-foot' }, h('span', { className: 'dsc-meta' }, t('wfPromptChars', { n: text.length })), refs.length > 0
            ? h('span', { className: 'dsc-wshop-prompt-refs' }, t('wfPromptRefs'), refs.map((ref) => h('span', { key: ref.raw, className: 'dsc-tag-chip dsc-tag-chip--mini' }, ref.raw)))
            : null));
    };
    const renderOptionField = (param) => {
        const effective = hasOverride(runValues, param.name) ? runValues[param.name] : param.default;
        const value = effective === undefined || effective === null ? '' : String(effective);
        const options = param.options.map((option) => String(option));
        return h('div', { key: param.id, className: 'dsc-wshop-field' }, h('label', { htmlFor: `dsc-run-${param.id}` }, param.label || param.name), h('select', {
            id: `dsc-run-${param.id}`,
            className: 'dsc-input',
            value: options.includes(value) ? value : '',
            onChange: (event) => setRunValue(param.name, event.target.value),
        }, !options.includes(value) ? h('option', { value: '', disabled: true }, t('wfRunInvalidOption', { value })) : null, options.map((option) => h('option', { key: option, value: option }, option))));
    };
    const renderNumberField = (param) => {
        const explicit = hasOverride(runValues, param.name);
        const effective = explicit ? runValues[param.name] : param.default;
        const random = param.random === true && !explicit;
        return h('div', { key: param.id, className: 'dsc-wshop-field' }, h('div', { className: 'dsc-wshop-field-head' }, h('label', { htmlFor: `dsc-run-${param.id}` }, param.label || param.name), param.random === true
            ? h('label', { className: 'dsc-wshop-check' }, h('input', {
                type: 'checkbox',
                checked: random,
                onChange: (event) => {
                    if (event.target.checked)
                        setRunValue(param.name, undefined);
                    else
                        setRunValue(param.name, typeof param.default === 'number' ? param.default : 0);
                },
            }), t('wfRandomEach'))
            : null), h(RunNumberField, {
            key: `${param.id}:${random ? 'random' : 'fixed'}`,
            id: `dsc-run-${param.id}`,
            param,
            value: random ? undefined : effective,
            disabled: random,
            placeholder: random ? t('wfRandomEach') : '',
            onChange: (value) => setRunValue(param.name, value),
        }));
    };
    const renderBooleanField = (param) => {
        const effective = hasOverride(runValues, param.name) ? runValues[param.name] : param.default;
        return h('label', { key: param.id, className: 'dsc-wshop-check dsc-wshop-field' }, h('input', {
            type: 'checkbox',
            checked: effective === true,
            onChange: (event) => setRunValue(param.name, event.target.checked),
        }), param.label || param.name);
    };
    const promptCard = groups.texts.length > 0
        ? h('section', { className: 'dsc-wshop-card dsc-wshop-prompt' }, h('div', { className: 'dsc-wshop-card-head' }, h('h3', null, t('wfPromptSection')), h('span', { className: 'dsc-wshop-card-hint' }, t('wfPromptHint'))), groups.texts.map(renderTextField))
        : null;
    const refCard = groups.uploads.length > 0
        ? h('section', { className: 'dsc-wshop-card dsc-wshop-refs' }, h('div', { className: 'dsc-wshop-card-head' }, h('h3', null, t('wfRefSection')), h('span', { className: 'dsc-wshop-card-hint' }, t('wfRefCount', { ready: preflight.uploadsReady, total: preflight.uploadsTotal }))), h('div', { className: 'dsc-wshop-uploads' }, uploadsWithOrdinals.map(renderUpload)), h(LoadArea, {
            t,
            onChange: onLoadInfoChange,
            refreshKey: loadAreaVersion,
            onNotice,
        }))
        : null;
    const showParams = groups.options.length + groups.numbers.length + groups.booleans.length + groups.other.length > 0;
    const paramsCard = showParams
        ? h('section', { className: 'dsc-wshop-card dsc-wshop-params' }, h('div', { className: 'dsc-wshop-card-head' }, h('h3', null, t('wfRunParamsTitle')), h('span', { className: 'dsc-wshop-card-hint' }, t('wfRunParamsCount', { n: workflow.parameters?.length ?? 0 }))), groups.options.map(renderOptionField), groups.numbers.map(renderNumberField), groups.booleans.map(renderBooleanField), groups.other.length > 0 ? h('div', { className: 'dsc-wshop-hint' }, t('wfRunAdvancedHint', { n: groups.other.length })) : null)
        : null;
    const recentMedia = recentAsset?.media?.[0];
    const previewable = recentMedia?.url !== undefined && onPreview !== undefined;
    const previewRecent = () => {
        if (previewable)
            onPreview([recentMedia.url], [recentMedia.kind], 0);
    };
    const recentContent = recentMedia !== undefined && recentMedia !== null
        ? h('div', { className: 'dsc-wshop-recent-body' }, h('button', {
            type: 'button',
            className: 'dsc-wshop-recent-media',
            onClick: previewRecent,
            disabled: !previewable,
            title: recentMedia.filename,
            'aria-label': t('wfView'),
        }, recentMedia.kind === 'image'
            ? h('img', { src: recentMedia.url, alt: recentMedia.filename })
            : recentMedia.kind === 'video'
                ? h('video', { src: recentMedia.url, preload: 'metadata', muted: true, playsInline: true })
                : h('span', { className: 'dsc-wshop-recent-audio' }, '♪'), previewable ? h('span', { className: 'dsc-wshop-play' }, '▶') : null), h('div', { className: 'dsc-wshop-recent-name', title: recentMedia.filename }, recentMedia.filename), h('div', { className: 'dsc-wshop-card-hint' }, [
            recentMedia.width !== undefined && recentMedia.height !== undefined ? `${recentMedia.width} × ${recentMedia.height}` : null,
            recentAsset.ts !== undefined ? formatTs(recentAsset.ts) : null,
        ].filter(Boolean).join(' · ')), h('div', { className: 'dsc-wshop-recent-actions' }, previewable
            ? h('button', { type: 'button', className: 'dsc-btn dsc-btn--sm', onClick: previewRecent }, t('wfView'))
            : null, onOpenAssets !== undefined
            ? h('button', { type: 'button', className: 'dsc-wshop-link', onClick: onOpenAssets }, t('wfOpenAssets'))
            : null))
        : h('div', { className: 'dsc-wshop-recent-empty' }, t('wfRecentEmpty'));
    const recentCard = h('section', { className: 'dsc-wshop-card dsc-wshop-recent' }, h('div', { className: 'dsc-wshop-card-head' }, h('h3', null, t('wfRecentTitle')), onOpenAssets !== undefined
        ? h('button', { type: 'button', className: 'dsc-wshop-link dsc-wshop-card-action', onClick: onOpenAssets }, t('wfOpenAssets'))
        : null), recentContent);
    const skillReady = workflow.skillDir !== undefined;
    const skillCard = h('section', { className: 'dsc-wshop-card dsc-wshop-skill' }, h('div', { className: 'dsc-wshop-card-head' }, h('h3', null, t('skillButton')), h('span', { className: skillReady ? 'dsc-badge dsc-badge--ok' : 'dsc-badge' }, skillReady ? (workflow.requireSkill === true ? t('skillBadgeRequired') : t('skillBadge')) : t('wfSkillUnset'))), h('p', { className: 'dsc-wshop-skill-text' }, skillReady ? t('wfSkillReady') : t('wfSkillEmpty')), h('button', {
        type: 'button',
        className: 'dsc-btn',
        disabled: busy,
        onClick: () => onSkill(workflow),
    }, skillReady ? t('skillButton') : t('wfSkillCreate')));
    return h('main', { className: 'dsc-wshop-main' }, h(WorkshopTopbar, { t, name: workflow.name, onOpenLibrary }), h('div', { className: 'dsc-wshop-main-scroll' }, notice !== null ? h('div', { className: 'dsc-ok dsc-wshop-banner' }, notice) : null, error !== null ? h('div', { className: 'dsc-wshop-banner dsc-wshop-banner--error' }, h(ErrorNote, { t, message: error })) : null, h('div', { className: 'dsc-wshop-detail-head' }, h('div', { className: 'dsc-wshop-title-wrap' }, h('div', { className: 'dsc-wshop-title-row' }, h('h2', { className: 'dsc-wshop-title' }, workflow.name), h('span', { className: 'dsc-badge dsc-badge--ok' }, t('wfFilterRunnable')), h('span', { className: 'dsc-badge' }, 'API'), ...(workflow.tags ?? []).map((tag) => h('span', { key: tag, className: 'dsc-tag-chip dsc-tag-chip--mini' }, tag))), workflow.description !== undefined && workflow.description !== '' ? h('p', { className: 'dsc-wshop-desc' }, workflow.description) : null, h('div', { className: 'dsc-wshop-idline' }, h('span', null, `ID ${workflow.id}`), workflow.updatedAt !== undefined ? h('span', null, ` · ${t('wfUpdated')} ${formatTs(workflow.updatedAt)}`) : null, workflow.comfyuiFile !== undefined && onViewCanvas !== undefined
        ? h('button', { type: 'button', className: 'dsc-wshop-link', onClick: () => onViewCanvas(workflow.comfyuiFile) }, ` · ${t('wfSourceCanvas')} ${workflow.comfyuiFile}`)
        : null)), h('div', { className: 'dsc-wshop-head-actions' }, h('button', {
        type: 'button',
        className: 'dsc-btn dsc-btn--sm',
        onClick: copyWorkflowName,
        title: t('wfNameCopyHint'),
    }, t('wfCopyNameButton')), h('button', {
        type: 'button',
        className: 'dsc-btn dsc-btn--sm',
        disabled: busy,
        onClick: () => onSkill(workflow),
    }, t('skillButton')), h('button', {
        type: 'button',
        className: 'dsc-btn dsc-btn--sm',
        disabled: busy,
        onClick: () => onEdit(workflow),
    }, t('wfEdit')), h('button', {
        type: 'button',
        className: 'dsc-btn dsc-btn--sm dsc-btn--danger',
        disabled: busy,
        onClick: () => onDelete(workflow),
    }, t('wfDelete')))), deleting !== null && deleting.id === workflow.id
        ? h('div', { className: 'dsc-wshop-danger' }, h('div', { className: 'dsc-wshop-danger-title' }, t('skillDeleteWithWorkflow')), h('div', { className: 'dsc-row' }, h('button', {
            type: 'button',
            className: 'dsc-btn dsc-btn--danger',
            disabled: busy,
            onClick: () => onDeleteChoice(true),
        }, t('skillDeleteBoth')), h('button', {
            type: 'button',
            className: 'dsc-btn',
            disabled: busy,
            onClick: () => onDeleteChoice(false),
        }, t('skillKeepPack')), h('button', { type: 'button', className: 'dsc-btn', onClick: onCancelDelete }, t('cancel'))))
        : null, h('section', { className: `dsc-wshop-preflight${hasIssues ? ' dsc-wshop-preflight--warn' : ''}` }, h('div', { className: 'dsc-wshop-preflight-head' }, h('span', { className: 'dsc-wshop-preflight-glyph' }, hasIssues ? '!' : '✓'), h('span', { className: 'dsc-wshop-preflight-title' }, hasIssues ? t('wfPreflightWarn', { n: preflight.issues.length }) : t('wfPreflightPass')), preflight.uploadsTotal > 0
        ? h('span', { className: 'dsc-wshop-chip' }, t('wfPreflightMaterials', { ready: preflight.uploadsReady, total: preflight.uploadsTotal }))
        : null, preflight.promptsTotal > 0
        ? h('span', { className: 'dsc-wshop-chip' }, t('wfPreflightPrompts', { ready: preflight.promptsReady, total: preflight.promptsTotal }))
        : null, preflight.paramsTotal > 0
        ? h('span', { className: 'dsc-wshop-chip' }, t('wfPreflightParams', { ready: preflight.paramsReady, total: preflight.paramsTotal }))
        : null, preflight.resolvedDefaults > 0
        ? h('span', { className: 'dsc-wshop-chip dsc-wshop-chip--warn' }, t('wfPreflightResolved', { n: preflight.resolvedDefaults }))
        : null, h('span', { className: 'dsc-wshop-preflight-hint' }, t('wfPreflightHint'))), hasIssues
        ? h('div', { className: 'dsc-wshop-issues' }, preflight.issues.map((issue, index) => h('div', { key: index, className: 'dsc-wshop-issue' }, `${issue.severity === 'error' ? '• ' : '· '}${issue.message}`)))
        : null), h('div', { className: 'dsc-wshop-grid' }, promptCard, refCard, paramsCard, recentCard, skillCard)), h('div', { className: 'dsc-wshop-runbar' }, h('div', { className: 'dsc-wshop-run-summary' }, h('span', { className: `dsc-wshop-run-glyph${hasIssues ? ' dsc-wshop-run-glyph--warn' : ''}` }, hasIssues ? '!' : '✓'), h('span', null, hasIssues ? t('wfPreflightWarn', { n: preflight.issues.length }) : t('wfPreflightPass')), h('span', { className: 'dsc-wshop-run-hint' }, t('wfRunHint'))), h('div', { className: 'dsc-wshop-run-actions' }, onOpenQueue !== undefined
        ? h('button', { type: 'button', className: 'dsc-btn', onClick: onOpenQueue }, t('wfOpenQueue'))
        : null, h('button', {
        type: 'button',
        className: 'dsc-btn dsc-btn--primary dsc-wshop-run-btn',
        disabled: busy,
        onClick: runNow,
    }, t('wfRunBackground')))), pickerParam !== null
        ? h(LoadPicker, {
            t,
            files,
            current: pickerCurrent,
            title: t('wfPickMaterial'),
            allowedKinds: [pickerParam.upload],
            onUpload: uploadFile,
            onPick: (file) => {
                setRunValue(pickerParam.name, file.name);
                setPickerParam(null);
            },
            onClose: () => setPickerParam(null),
        })
        : null);
}
function WorkflowsTab({ t, onPreview, onOpenQueue, onOpenAssets }) {
    const [list, setList] = useState(null);
    const [comfyui, setComfyui] = useState(null);
    const [assets, setAssets] = useState([]);
    const [loadInfo, setLoadInfo] = useState({ slots: [], files: [] });
    const [loadAreaVersion, setLoadAreaVersion] = useState(0);
    const [error, setError] = useState(null);
    const [comfyuiError, setComfyuiError] = useState(null);
    const [notice, setNotice] = useState(null);
    const [editing, setEditing] = useState(null);
    const [busy, setBusy] = useState(false);
    const [viewing, setViewing] = useState(null);
    const [extract, setExtract] = useState(null);
    /** Open transfer dialog: 'export' | 'import', null = closed. */
    const [transfer, setTransfer] = useState(null);
    const [tagFilter, setTagFilter] = useState(null);
    const [skillFor, setSkillFor] = useState(null);
    /** A delete waiting on the user's answer about the workflow's skill pack. */
    const [deleting, setDeleting] = useState(null);
    const [selectedId, setSelectedId] = useState(null);
    const [libraryOpen, setLibraryOpen] = useState(false);
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const refreshLoadArea = useCallback(async () => {
        const data = await getJson('/comfyui/loadarea').catch(() => undefined);
        if (data?.ok === true)
            setLoadInfo({ slots: data.slots ?? (data.current !== null && data.current !== undefined ? [data.current] : []), files: data.files ?? [] });
        setLoadAreaVersion((value) => value + 1);
    }, []);
    const load = async () => {
        try {
            setList(await getList('/comfyui/workflows', 'workflows'));
            setError(null);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
        try {
            setComfyui(await getList('/comfyui/comfy-workflows', 'workflows'));
            setComfyuiError(null);
        }
        catch (cause) {
            setComfyuiError(cause instanceof Error ? cause.message : String(cause));
        }
        try {
            setAssets(await getList('/comfyui/assets', 'assets'));
        }
        catch {
            // Keep the last asset list; recent-output thumbnails are optional.
        }
    };
    useEffect(() => {
        let cancelled = false;
        void getList('/comfyui/workflows', 'workflows').then((workflows) => {
            if (!cancelled)
                setList(workflows);
        }).catch((cause) => {
            if (!cancelled)
                setError(cause instanceof Error ? cause.message : String(cause));
        });
        void getList('/comfyui/comfy-workflows', 'workflows').then((workflows) => {
            if (!cancelled)
                setComfyui(workflows);
        }).catch((cause) => {
            if (!cancelled)
                setComfyuiError(cause instanceof Error ? cause.message : String(cause));
        });
        void getList('/comfyui/assets', 'assets').then((items) => {
            if (!cancelled)
                setAssets(items);
        }).catch(() => undefined);
        void getJson('/comfyui/loadarea').then((data) => {
            if (!cancelled && data?.ok === true)
                setLoadInfo({ slots: data.slots ?? (data.current !== null && data.current !== undefined ? [data.current] : []), files: data.files ?? [] });
        }).catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, []);
    /** Persist the current draft; returns the saved workflow id, or null on failure (error already set). */
    const persist = async () => {
        if (editing === null)
            return null;
        setBusy(true);
        setError(null);
        setNotice(null);
        let workflow;
        if (typeof editing.workflow === 'string') {
            try {
                workflow = JSON.parse(editing.workflow);
            }
            catch {
                setError(t('wfJsonError'));
                setBusy(false);
                return null;
            }
        }
        else {
            workflow = editing.workflow;
        }
        try {
            const body = {
                name: String(editing.name ?? ''),
                description: String(editing.description ?? ''),
                workflow,
                parameters: editing.parameters ?? [],
                tags: editing.tags ?? [],
            };
            if (editing.id !== undefined)
                body.id = editing.id;
            const result = (await postJson('/comfyui/workflows', body));
            return result.workflow?.id ?? (typeof editing.id === 'string' ? editing.id : null);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
            return null;
        }
        finally {
            setBusy(false);
        }
    };
    const save = async () => {
        const id = await persist();
        if (id === null)
            return;
        setEditing(null);
        setSelectedId(id);
        await load();
    };
    /** Save the draft, then immediately queue it with the saved parameters. */
    const saveAndRun = async () => {
        const id = await persist();
        if (id === null)
            return;
        setEditing(null);
        setSelectedId(id);
        await load();
        await run(id);
    };
    const run = async (id, values = {}) => {
        setBusy(true);
        setError(null);
        setNotice(null);
        try {
            const result = (await postJson('/comfyui/workflows/run', { id, parameters: values }));
            setNotice(`${t('wfQueued')} ${shortId(result.promptId)}`);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
        finally {
            setBusy(false);
        }
    };
    /** Delete a workflow. A workflow carrying a skill pack asks first: the pack
     * holds hand-written notes that nothing else can restore. */
    const remove = async (id, deleteSkill = false) => {
        setBusy(true);
        setError(null);
        try {
            await postJson('/comfyui/workflows/delete', { id, deleteSkill });
            await load();
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
        finally {
            setBusy(false);
        }
    };
    const requestRemove = (workflow) => {
        if (workflow.skillDir !== undefined) {
            setDeleting(workflow);
            return;
        }
        void remove(workflow.id);
    };
    const runExtract = async (state) => {
        setBusy(true);
        try {
            const data = (await postJson('/comfyui/comfy-workflows/extract', { file: state.file, mode: state.mode }));
            if (data.ok !== true)
                throw new Error(data.error ?? 'failed to extract');
            const warnings = Array.isArray(data.warnings) ? data.warnings : [];
            setNotice(`${state.file} → ${t('wfExtractedNotice')}${warnings.length > 0 ? `（${t('wfExtractWarnings', { n: warnings.length })}：${warnings.join('；')}）` : ''}`);
            setExtract(null);
            await load();
        }
        catch (cause) {
            setExtract({ ...state, error: cause instanceof Error ? cause.message : String(cause) });
        }
        finally {
            setBusy(false);
        }
    };
    const importFile = (file) => {
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsed = JSON.parse(String(reader.result));
                setEditing({ name: file.name.replace(/\.json$/i, ''), workflow: parsed });
                setError(null);
            }
            catch {
                setError(t('wfJsonError'));
            }
        };
        reader.readAsText(file);
    };
    const view = async (file) => {
        setBusy(true);
        setError(null);
        try {
            const data = await getJson(`/comfyui/comfy-workflows?file=${encodeURIComponent(file)}`);
            if (data.ok !== true || data.workflow === undefined) {
                throw new Error(data.error ?? 'failed to read workflow');
            }
            setViewing({ file, graph: data.workflow });
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
        finally {
            setBusy(false);
        }
    };
    const selectApi = (id) => {
        setSelectedId(id);
        setLibraryOpen(false);
        setError(null);
        setNotice(null);
    };
    const openCanvas = (workflow) => {
        setLibraryOpen(false);
        setError(null);
        if (workflow.derived.length > 0) {
            const derived = (list ?? []).find((entry) => entry.id === workflow.derived[0].libraryId);
            if (derived !== undefined) {
                setSelectedId(derived.id);
                setNotice(null);
                return;
            }
        }
        setExtract({ file: workflow.name, analysis: null, error: null, mode: 'split' });
    };
    const openNew = () => {
        setLibraryOpen(false);
        setError(null);
        setEditing({ workflow: {}, parameters: [], tags: [] });
    };
    const openEdit = (workflow) => {
        setLibraryOpen(false);
        setError(null);
        setEditing({ ...workflow, workflow: JSON.stringify(workflow.workflow, null, 2), parameters: workflow.parameters ?? [], tags: workflow.tags ?? [] });
    };
    const openSkill = (workflow) => {
        setLibraryOpen(false);
        setError(null);
        setSkillFor(workflow);
    };
    const openView = (file) => {
        setLibraryOpen(false);
        setError(null);
        void view(file);
    };
    const resolveDelete = (deleteSkill) => {
        if (deleting === null)
            return;
        const target = deleting;
        setDeleting(null);
        void remove(target.id, deleteSkill);
    };
    if (skillFor !== null) {
        return h(SkillPackEditor, {
            t,
            workflow: skillFor,
            onBack: () => { setSkillFor(null); void load(); },
            onChanged: () => { void load(); },
        });
    }
    if (viewing !== null) {
        return h(WorkflowView, { t, file: viewing.file, graph: viewing.graph, onBack: () => setViewing(null) });
    }
    if (extract !== null) {
        return h(ExtractDialog, { t, state: extract, onUpdate: setExtract, onRun: (state) => runExtract(state), onClose: () => setExtract(null) });
    }
    if (transfer === 'export') {
        return h(ExportDialog, {
            t,
            workflows: list ?? [],
            onClose: () => setTransfer(null),
            onDone: (notice) => { setTransfer(null); setNotice(notice); void load(); },
        });
    }
    if (transfer === 'import') {
        return h(ImportDialog, {
            t,
            onClose: () => setTransfer(null),
            onDone: (notice) => { setTransfer(null); setNotice(notice); void load(); },
        });
    }
    if (list === null) {
        if (error !== null)
            return h('div', null, h(ErrorNote, { t, message: error }));
        return h('div', { className: 'dsc-meta' }, '…');
    }
    if (editing !== null) {
        return h('div', { className: 'dsc-form' }, h('div', { className: 'dsc-field' }, h('label', null, t('wfName')), h('input', { className: 'dsc-input', value: editing.name ?? '', onChange: (event) => setEditing({ ...editing, name: event.target.value }) })), h('div', { className: 'dsc-field' }, h('label', null, t('wfDesc')), h('textarea', { className: 'dsc-textarea', placeholder: t('wfDescPlaceholder'), value: editing.description ?? '', onChange: (event) => setEditing({ ...editing, description: event.target.value }) })), h('div', { className: 'dsc-field' }, h('label', null, t('wfTags')), h(TagEditor, { t, tags: editing.tags ?? [], onChange: (tags) => setEditing({ ...editing, tags }) })), h('div', { className: 'dsc-field' }, h('label', null, t('wfParams')), h(ParameterEditor, {
            t,
            params: editing.parameters ?? [],
            workflow: parseDraftWorkflow(editing.workflow),
            onChange: (parameters) => setEditing({ ...editing, parameters }),
        })), h('div', { className: 'dsc-field' }, h('label', null, t('wfJson')), h('textarea', {
            className: 'dsc-textarea dsc-textarea--json',
            value: typeof editing.workflow === 'string' ? editing.workflow : JSON.stringify(editing.workflow ?? {}, null, 2),
            onChange: (event) => setEditing({ ...editing, workflow: event.target.value }),
        })), notice !== null ? h('div', { className: 'dsc-ok' }, notice) : null, error !== null ? h(ErrorNote, { t, message: error }) : null, h('div', { className: 'dsc-row' }, h('button', { className: 'dsc-btn', disabled: busy, onClick: () => void save() }, t('wfSave')), h('button', { className: 'dsc-btn', disabled: busy, onClick: () => void saveAndRun() }, t('wfSaveRun')), h('button', { className: 'dsc-btn', disabled: busy, onClick: () => { setEditing(null); setError(null); } }, t('wfCancel'))));
    }
    const selected = selectedId !== null ? list.find((workflow) => workflow.id === selectedId) : undefined;
    const selectedWorkflow = selected ?? list[0] ?? null;
    const recentAsset = selectedWorkflow !== null ? latestAssetOf(assets, selectedWorkflow.name) : undefined;
    const openLibrary = () => setLibraryOpen(true);
    const closeLibrary = () => setLibraryOpen(false);
    return h('div', { className: `dsc-wshop${libraryOpen ? ' dsc-wshop--library-open' : ''}` }, h(WorkflowLibrary, {
        t,
        apiWorkflows: list,
        canvasWorkflows: comfyui ?? [],
        canvasLoading: comfyui === null && comfyuiError === null,
        canvasError: comfyuiError,
        assets,
        selectedId: selectedWorkflow?.id ?? null,
        search,
        onSearch: setSearch,
        statusFilter,
        onStatusFilter: setStatusFilter,
        tagFilter,
        onTagFilter: setTagFilter,
        onNew: openNew,
        onImportFile: importFile,
        onRefresh: () => { void load(); },
        onExportPresets: () => { setError(null); setTransfer('export'); },
        onImportPresets: () => { setError(null); setTransfer('import'); },
        onSelectApi: selectApi,
        onOpenCanvas: openCanvas,
        onViewCanvas: openView,
        onCloseLibrary: closeLibrary,
        busy,
    }), h('div', { className: 'dsc-wshop-backdrop', onClick: closeLibrary }), selectedWorkflow !== null
        ? h(WorkflowRunPanel, {
            key: `${selectedWorkflow.id}:${selectedWorkflow.updatedAt ?? ''}`,
            t,
            workflow: selectedWorkflow,
            recentAsset,
            loadInfo,
            loadAreaVersion,
            onLoadInfoChange: setLoadInfo,
            onRefreshLoadArea: refreshLoadArea,
            onRun: run,
            onEdit: openEdit,
            onSkill: openSkill,
            onDelete: requestRemove,
            deleting,
            onDeleteChoice: resolveDelete,
            onCancelDelete: () => setDeleting(null),
            busy,
            error,
            notice,
            onNotice: setNotice,
            onOpenAssets,
            onOpenQueue,
            onOpenLibrary: openLibrary,
            onViewCanvas: openView,
            onPreview,
        })
        : h('main', { className: 'dsc-wshop-main' }, h(WorkshopTopbar, { t, name: null, onOpenLibrary: openLibrary }), h('div', { className: 'dsc-wshop-main-scroll' }, error !== null ? h(ErrorNote, { t, message: error }) : null, h('div', { className: 'dsc-wshop-empty' }, h('div', { className: 'dsc-wshop-empty-title' }, t('wfEmpty')), h('div', { className: 'dsc-wshop-empty-hint' }, t('wfEmptyDetail'))))));
}

/** Extract-mode chooser: shows the canvas analysis and lets the user pick how
 * to extract runnable API workflows from a ComfyUI-side graph. */
function ExtractDialog(props) {
    const { t, state, onUpdate, onRun, onClose } = props;
    useEffect(() => {
        if (state.analysis === null && state.error === null) {
            let cancelled = false;
            void getJson(`/comfyui/comfy-workflows/analyze?file=${encodeURIComponent(state.file)}`)
                .then((data) => {
                if (cancelled)
                    return;
                if (data.ok !== true || data.analysis === undefined)
                    onUpdate({ ...state, error: data.error ?? 'failed to analyze' });
                else if (data.analysis.ok !== true)
                    onUpdate({ ...state, error: data.analysis.error });
                else
                    onUpdate({ ...state, analysis: data.analysis, mode: data.analysis.mode === 'single' ? 'all' : 'split' });
            })
                .catch((cause) => {
                if (!cancelled)
                    onUpdate({ ...state, error: cause instanceof Error ? cause.message : String(cause) });
            });
            return () => {
                cancelled = true;
            };
        }
        return undefined;
    });
    const modes = [
        { mode: 'all', label: t('wfExtractModeAll'), hint: t('wfExtractModeAllHint') },
        { mode: 'split', label: t('wfExtractModeSplit'), hint: t('wfExtractModeSplitHint') },
        { mode: 'main', label: t('wfExtractModeMain'), hint: t('wfExtractModeMainHint') },
    ];
    const analysis = state.analysis;
    return h('div', { className: 'dsc-dialog' }, h('div', { className: 'dsc-dialog-head' }, h('span', { className: 'dsc-wf-name' }, `${t('wfExtractTitle')}: ${state.file}`), h('button', { className: 'dsc-panel-close', 'aria-label': t('close'), onClick: onClose }, '✕')), analysis === null
        ? h('div', { className: 'dsc-meta' }, '…')
        : h('div', null, h('div', { className: 'dsc-hint' }, `${t('wfComponents')}: ${analysis.components.length} · ${t('wfBypassed')}: ${analysis.bypassedCount} · ${t('wfIsolated')}: ${analysis.isolated.length}`), analysis.components.length > 0
            ? h('ul', { className: 'dsc-node-list' }, analysis.components.map((component) => h('li', { key: String(component.index) }, `${t('wfComponentLabel')} ${component.index}（${component.size} ${t('wfNodes')}）${component.groups.length > 0 ? `[${component.groups.slice(0, 3).join('+')}]` : ''}`)))
            : h('div', { className: 'dsc-meta' }, t('wfExtractEmpty')), h('div', { className: 'dsc-extract-modes' }, modes.map((entry) => h('label', { key: entry.mode, className: 'dsc-mode' }, h('input', {
            type: 'radio',
            name: 'extract-mode',
            checked: state.mode === entry.mode,
            onChange: () => onUpdate({ ...state, mode: entry.mode }),
        }), h('span', { className: 'dsc-mode-label' }, entry.label), h('span', { className: 'dsc-hint' }, entry.hint)))), state.error !== null ? h(ErrorNote, { t, message: state.error }) : null, h('div', { className: 'dsc-row' }, h('button', { className: 'dsc-btn', disabled: analysis.components.length === 0, onClick: () => void onRun(state) }, t('wfExtractRun')), h('button', { className: 'dsc-btn', onClick: onClose }, t('wfCancel')))));
}
/** Shared checkbox row for the transfer dialogs: name, badges, description. */
function TransferItem(props) {
    return h('label', { className: 'dsc-transfer-item' }, h('input', { type: 'checkbox', checked: props.checked, onChange: props.onToggle }), h('span', { className: 'dsc-transfer-item-name', title: props.name }, props.name), props.paramBadge !== null ? h('span', { className: 'dsc-badge' }, props.paramBadge) : null, props.skillBadge !== null ? h('span', { className: 'dsc-badge dsc-badge--ok' }, props.skillBadge) : null, props.description !== ''
        ? h('span', { className: 'dsc-transfer-item-desc', title: props.description }, props.description)
        : null, props.warnings.length > 0
        ? h('span', { className: 'dsc-transfer-item-desc dsc-danger-text', title: props.warnings.join('；') }, props.warnings.join('；'))
        : null);
}
/** While a transfer dialog is open, swallow drag events aimed at the host
 * page. The conversation shell attaches dropped files to the chat with
 * document-level bubble listeners, so dragging a preset toward the dialog
 * also dropped it into the conversation. Window-capture listeners run before
 * any document-bubble handler and shield everything OUTSIDE the dialog;
 * events landing inside the dialog pass through — the dialog box itself must
 * stopPropagation() them at React's dispatch root, or they bubble on to the
 * document and the shell attaches the file anyway. */
function DragGuard() {
    useEffect(() => {
        const guard = (event) => {
            if (event.target instanceof Element && event.target.closest('.dsc-transfer') !== null)
                return;
            event.preventDefault();
            event.stopPropagation();
        };
        for (const type of ['dragenter', 'dragover', 'drop'])
            window.addEventListener(type, guard, true);
        return () => {
            for (const type of ['dragenter', 'dragover', 'drop'])
                window.removeEventListener(type, guard, true);
        };
    }, []);
    return null;
}
/** Export dialog: pick library workflows (checkboxes + select-all, all
 * pre-selected) and download one preset package. Packaging happens host-side;
 * the dialog lists, selects, and submits a native form download. */
function ExportDialog(props) {
    const { t, workflows } = props;
    const [selected, setSelected] = useState(() => new Set(workflows.map((workflow) => workflow.id)));
    const [busy, setBusy] = useState(false);
    const toggle = (id) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id))
                next.delete(id);
            else
                next.add(id);
            return next;
        });
    };
    const allSelected = workflows.length > 0 && selected.size === workflows.length;
    const toggleAll = () => {
        setSelected(allSelected ? new Set() : new Set(workflows.map((workflow) => workflow.id)));
    };
    /** Ask the Host to prepare a signed download link and hand it to the browser's
     * native download path. The Host's package is built twice (once to report what
     * was selected, once when the download is fetched) — the list is small and this
     * keeps the browser from ever needing the Host API's credentials for an <a>. */
    const exportSelected = () => {
        if (busy)
            return;
        setBusy(true);
        void (async () => {
            try {
                const result = await postJson('/comfyui/workflows/export-link', { ids: [...selected] });
                if (result.ok !== true || typeof result.url !== 'string')
                    throw new Error(result.error ?? 'export failed');
                const anchor = document.createElement('a');
                anchor.href = result.url;
                anchor.download = result.filename ?? 'dsh-comfyui-presets.zip';
                anchor.rel = 'noreferrer';
                document.body.append(anchor);
                anchor.click();
                anchor.remove();
                const names = (result.names ?? selectedNames()).join('、');
                let notice = t('transferExportDone', { n: result.count ?? selected.size, names });
                if (Array.isArray(result.warnings) && result.warnings.length > 0)
                    notice += ' ' + t('transferExportWarnings', { warnings: result.warnings.join('；') });
            props.onDone(notice);
            }
            catch (cause) {
                props.onDone(`${t('error')}: ${cause instanceof Error ? cause.message : String(cause)}`);
            }
            finally {
                setBusy(false);
            }
        })();
    };
    /** Names behind the current selection, dialog order, with pack-bearing
     * entries annotated. Shown next to the submit button so "what will be
     * packaged — and will it carry skills" is readable at the decision point:
     * a selection that happens to exclude the one pack-bearing workflow looks
     * exactly like "skills export unreliably" from the zip alone. */
    const selectedNames = () => workflows
        .filter((workflow) => selected.has(workflow.id))
        .map((workflow) => (workflow.skillDir !== undefined ? `${workflow.name} (${t('skillBadge')})` : workflow.name));
    return h('div', { className: 'dsc-picker-overlay', onClick: props.onClose }, h(DragGuard), h('div', {
        className: 'dsc-transfer',
        onClick: (event) => event.stopPropagation(),
        // Absorb drag events inside the dialog: without stopPropagation they
        // bubble past React's dispatch root to the document, where the shell's
        // composer listeners attach the file to the conversation.
        onDragEnter: (event) => { event.preventDefault(); event.stopPropagation(); },
        onDragOver: (event) => { event.preventDefault(); event.stopPropagation(); },
        onDrop: (event) => { event.preventDefault(); event.stopPropagation(); },
    }, h('div', { className: 'dsc-transfer-head' }, h('span', { className: 'dsc-transfer-title' }, t('transferExportTitle')), h('button', { className: 'dsc-panel-close', 'aria-label': t('close'), onClick: props.onClose }, '✕')), workflows.length === 0
        ? h('div', { className: 'dsc-transfer-empty' }, t('transferExportEmpty'))
        : h('div', { className: 'dsc-transfer-body' }, h('div', { className: 'dsc-transfer-bar' }, h('span', { className: 'dsc-hint' }, t('transferExportHint', { total: workflows.length, selected: selected.size })), h('button', { className: 'dsc-btn dsc-btn--sm', onClick: toggleAll }, allSelected ? t('transferSelectNone') : t('transferSelectAll'))), h('div', { className: 'dsc-transfer-list' }, workflows.map((workflow) => h(TransferItem, {
            key: workflow.id,
            name: workflow.name,
            description: workflow.description,
            paramBadge: (workflow.parameters ?? []).length > 0 ? t('transferParamBadge', { n: (workflow.parameters ?? []).length }) : null,
            skillBadge: workflow.skillDir !== undefined ? t('skillBadge') : null,
            warnings: [],
            checked: selected.has(workflow.id),
            onToggle: () => toggle(workflow.id),
        })))), selected.size > 0
        ? h('div', { className: 'dsc-transfer-note' }, h('span', { className: 'dsc-hint', title: selectedNames().join('、') }, t('transferSelectedList', { names: selectedNames().join('、') })))
        : null, h('div', { className: 'dsc-transfer-actions' }, workflows.length === 0
        ? null
        : h('button', {
            className: 'dsc-btn dsc-btn--primary',
            disabled: busy || selected.size === 0,
            onClick: () => exportSelected(),
        }, busy ? t('transferExporting') : t('transferExportRun', { n: selected.size })), h('button', { className: 'dsc-btn', disabled: busy, onClick: props.onClose }, t('cancel')))));
}
/** Import dialog: choose a preset package (file picker or drag-drop), see
 * what it offers, then import the selection as NEW workflows. The file is
 * POSTed twice by design — analyze and apply parse the same bytes, so the
 * host needs no temp-file staging or cleanup. */
function ImportDialog(props) {
    const { t } = props;
    const [file, setFile] = useState(null);
    const [analysis, setAnalysis] = useState(null);
    const [selected, setSelected] = useState(new Set());
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [results, setResults] = useState(null);
    const [imported, setImported] = useState(0);
    const [dragOver, setDragOver] = useState(false);
    /** Phase 1: upload the package for analysis (no server-side writes). */
    const analyze = async (picked) => {
        setBusy(true);
        setError(null);
        try {
            const bytes = await picked.arrayBuffer();
            const data = await postRaw('/comfyui/workflows/import/analyze', bytes);
            if (data.ok !== true || data.analysis === undefined)
                throw new Error(data.error ?? 'failed to analyze');
            setFile(picked);
            setAnalysis(data.analysis);
            setSelected(new Set(data.analysis.workflows.map((entry) => entry.index)));
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
        finally {
            setBusy(false);
        }
    };
    const toggle = (index) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(index))
                next.delete(index);
            else
                next.add(index);
            return next;
        });
    };
    const allSelected = analysis !== null && analysis.workflows.length > 0 && selected.size === analysis.workflows.length;
    const toggleAll = () => {
        if (analysis === null)
            return;
        setSelected(allSelected ? new Set() : new Set(analysis.workflows.map((entry) => entry.index)));
    };
    /** Phase 2: re-upload the same bytes with the selection as manifest indexes. */
    const importSelected = async () => {
        if (file === null)
            return;
        setBusy(true);
        setError(null);
        try {
            const bytes = await file.arrayBuffer();
            const query = [...selected].join(',');
            const data = await postRaw(`/comfyui/workflows/import/apply?select=${query}`, bytes);
            if (data.ok !== true || data.results === undefined)
                throw new Error(data.error ?? 'failed to import');
            setResults(data.results);
            setImported(data.imported ?? 0);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
        finally {
            setBusy(false);
        }
    };
    const finish = () => {
        if (imported > 0)
            props.onDone(t('transferImportDone', { n: imported }));
        else
            props.onClose();
    };
    return h('div', { className: 'dsc-picker-overlay', onClick: props.onClose }, h(DragGuard), h('div', {
        className: 'dsc-transfer',
        onClick: (event) => event.stopPropagation(),
        // Absorb drag events inside the dialog: without stopPropagation they
        // bubble past React's dispatch root to the document, where the shell's
        // composer listeners attach the file to the conversation.
        onDragEnter: (event) => { event.preventDefault(); event.stopPropagation(); },
        onDragOver: (event) => { event.preventDefault(); event.stopPropagation(); },
        onDrop: (event) => { event.preventDefault(); event.stopPropagation(); },
    }, h('div', { className: 'dsc-transfer-head' }, h('span', { className: 'dsc-transfer-title' }, t('transferImportTitle')), h('button', { className: 'dsc-panel-close', 'aria-label': t('close'), onClick: props.onClose }, '✕')), h('div', { className: 'dsc-transfer-body' }, results !== null
        ? h('div', { className: 'dsc-transfer-list' }, results.map((outcome) => h('div', {
            key: outcome.index,
            className: `dsc-transfer-item dsc-transfer-item--static${outcome.ok ? ' dsc-transfer-item--ok' : ' dsc-transfer-item--fail'}`,
        }, h('span', { className: 'dsc-transfer-item-name', title: outcome.name }, outcome.ok
            ? t('transferImportedItem', { src: outcome.name, dst: outcome.newName ?? '' })
            : t('transferImportFailedItem', { src: outcome.name, reason: outcome.error ?? '' })), outcome.warnings.length > 0
            ? h('span', { className: 'dsc-transfer-item-desc', title: outcome.warnings.join('；') }, outcome.warnings.join('；'))
            : null)))
        : analysis === null
            ? h('label', {
                className: `dsc-transfer-drop${dragOver ? ' dsc-transfer-drop--over' : ''}`,
                onDragOver: (event) => { event.preventDefault(); setDragOver(true); },
                onDragLeave: () => setDragOver(false),
                onDrop: (event) => {
                    event.preventDefault();
                    setDragOver(false);
                    const dropped = event.dataTransfer?.files?.[0];
                    if (dropped !== undefined)
                        void analyze(dropped);
                },
            }, h('input', {
                type: 'file',
                accept: '.zip,application/zip,application/x-zip-compressed',
                style: { display: 'none' },
                onChange: (event) => {
                    const picked = event.target.files?.[0];
                    if (picked !== undefined)
                        void analyze(picked);
                    event.target.value = '';
                },
            }), busy ? t('transferImporting') : t('transferPickFile'))
            : h('div', { className: 'dsc-transfer-body' }, h('div', { className: 'dsc-transfer-bar' }, h('span', { className: 'dsc-hint' }, t('transferPackageInfo', { n: analysis.workflows.length, date: formatTs(analysis.exportedAt) })), h('button', { className: 'dsc-btn dsc-btn--sm', onClick: toggleAll }, allSelected ? t('transferSelectNone') : t('transferSelectAll'))), h('div', { className: 'dsc-transfer-list' }, analysis.workflows.map((entry) => h(TransferItem, {
                key: entry.index,
                name: entry.name,
                description: entry.description,
                paramBadge: entry.paramCount > 0 ? t('transferParamBadge', { n: entry.paramCount }) : null,
                skillBadge: entry.skill !== null
                    ? (entry.skill.required
                        ? t('transferSkillRequired', { n: entry.skill.fileCount })
                        : t('transferSkillBadge', { n: entry.skill.fileCount }))
                    : null,
                warnings: entry.warnings,
                checked: selected.has(entry.index),
                onToggle: () => toggle(entry.index),
            })))), error !== null ? h(ErrorNote, { t, message: error }) : null, analysis !== null && results === null ? h('div', { className: 'dsc-hint' }, t('transferImportNote')) : null, analysis === null && results === null ? h('div', { className: 'dsc-hint' }, t('transferPickHint')) : null), h('div', { className: 'dsc-transfer-actions' }, results !== null
        ? h('button', { className: 'dsc-btn dsc-btn--primary', onClick: finish }, t('transferFinish'))
        : analysis !== null
            ? h('button', {
                className: 'dsc-btn dsc-btn--primary',
                disabled: busy || selected.size === 0,
                onClick: () => { void importSelected(); },
            }, busy ? t('transferImporting') : t('transferImportRun', { n: selected.size }))
            : null, h('button', { className: 'dsc-btn', disabled: busy, onClick: results !== null ? finish : props.onClose }, t('cancel')))));
}
/** Read-only inspection of a ComfyUI-side saved workflow: node list + JSON. */
function WorkflowView(props) {
    const nodes = Array.isArray(props.graph.nodes)
        ? props.graph.nodes.filter((node) => node.mode !== 4 && typeof node.type === 'string' && node.type !== '')
        : [];
    const json = JSON.stringify(props.graph, null, 2);
    return h('div', { className: 'dsc-view' }, h('div', { className: 'dsc-view-head' }, h('span', { className: 'dsc-wf-name' }, props.file), h('button', { className: 'dsc-btn', onClick: props.onBack }, props.t('wfViewBack'))), h('div', { className: 'dsc-view-label' }, `${props.t('wfViewNodes')} (${nodes.length})`), nodes.length === 0
        ? h('div', { className: 'dsc-meta' }, props.t('wfViewEmpty'))
        : h('ul', { className: 'dsc-node-list' }, nodes.map((node) => h('li', { key: String(node.id) }, `${String(node.id)} · ${String(node.type)}`))), h('div', { className: 'dsc-view-label' }, props.t('wfViewJson')), h('textarea', { className: 'dsc-textarea dsc-textarea--json dsc-textarea--view', readOnly: true, value: json }));
}
/** Tab 2: asset preview — thumbnails of everything the plugin generated. */
function AssetsTab({ t, onPreview }) {
    const [assets, setAssets] = useState(null);
    const [error, setError] = useState(null);
    const [filter, setFilter] = useState(() => panelStore.getAssetFilter());
    const [query, setQuery] = useState('');
    const [kind, setKind] = useState('all');
    /** Asset awaiting the delete confirmation, if any. */
    const [pendingDelete, setPendingDelete] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const [notice, setNotice] = useState(null);
    const load = async () => {
        try {
            setAssets(await getList('/comfyui/assets', 'assets'));
            setError(null);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
    };
    useEffect(() => {
        let cancelled = false;
        void getList('/comfyui/assets', 'assets').then((items) => {
            if (!cancelled)
                setAssets(items);
        }).catch((cause) => {
            if (!cancelled)
                setError(cause instanceof Error ? cause.message : String(cause));
        });
        return () => {
            cancelled = true;
        };
    }, []);
    /** Delete the record and (when the output directory is known) its files. */
    const confirmDelete = async (asset) => {
        setDeleting(true);
        try {
            const result = (await postJson('/comfyui/assets/delete', { promptId: asset.promptId }));
            if (result.ok !== true)
                throw new Error(result.error ?? 'delete failed');
            setPendingDelete(null);
            setNotice(t('assetDeleteDone', { deleted: result.deleted ?? 0 }));
            if (Array.isArray(result.failures) && result.failures.length > 0) {
                setError(result.failures.join('; '));
            }
            await load();
        }
        catch (cause) {
            setError(t('assetDeleteFailed', { message: cause instanceof Error ? cause.message : String(cause) }));
            setPendingDelete(null);
        }
        finally {
            setDeleting(false);
        }
    };
    if (error !== null && assets === null)
        return h('div', null, h(ErrorNote, { t, message: error }));
    if (assets === null)
        return h('div', { className: 'dsc-meta' }, '…');
    const names = [...new Set(assets.map((asset) => asset.workflowName ?? ''))];
    const needle = query.trim().toLowerCase();
    const visible = assets.filter((asset) => {
        if (filter !== '' && (asset.workflowName ?? '') !== filter)
            return false;
        if (kind !== 'all' && !asset.media.some((item) => item.kind === kind))
            return false;
        if (needle === '')
            return true;
        return [asset.workflowName ?? '', ...asset.media.map((item) => item.filename)].join(' ').toLowerCase().includes(needle);
    });
    // Every media item in the visible grid, in display order, for the lightbox
    // sequence (videos/audio included so clicking a thumbnail can play it).
    const previewItems = visible.flatMap((asset) => asset.media.map((item) => ({ url: item.url, kind: item.kind })));
    const openAsset = (asset) => {
        const first = asset.media[0];
        const index = first !== undefined ? previewItems.findIndex((item) => item.url === first.url) : 0;
        onPreview(previewItems.map((item) => item.url), previewItems.map((item) => item.kind), index < 0 ? 0 : index);
    };
    return h('div', null, h('div', { className: 'dsc-toolbar dsc-assets-toolbar' }, h('input', {
        className: 'dsc-input dsc-assets-search',
        type: 'search',
        value: query,
        placeholder: t('assetSearchPlaceholder'),
        'aria-label': t('assetSearchPlaceholder'),
        onChange: (event) => setQuery(event.target.value),
    }), h('div', { className: 'dsc-chip-row dsc-asset-kind-row', role: 'group', 'aria-label': t('assetTypeLabel') }, [
        { key: 'all', label: t('assetTypeAll') },
        { key: 'image', label: t('assetTypeImage') },
        { key: 'video', label: t('assetTypeVideo') },
        { key: 'audio', label: t('assetTypeAudio') },
    ].map((entry) => h('button', {
        key: entry.key,
        type: 'button',
        className: `dsc-chip${kind === entry.key ? ' dsc-chip--active' : ''}`,
        onClick: () => setKind(entry.key),
    }, entry.label))), h('select', {
        className: 'dsc-input dsc-input--inline',
        value: filter,
        title: t('assetAll'),
        'aria-label': t('assetAll'),
        onChange: (event) => setFilter(event.target.value),
    }, h('option', { value: '' }, t('assetAll')), names.map((name) => h('option', { key: name, value: name }, name === '' ? '—' : name))), h('button', { className: 'dsc-btn', onClick: () => void load() }, t('refresh'))), error !== null ? h(ErrorNote, { t, message: error }) : null, notice !== null ? h('div', { className: 'dsc-ok' }, notice) : null, visible.length === 0
        ? h('div', { className: 'dsc-meta' }, assets.length === 0 ? t('assetEmpty') : t('assetNoMatch'))
        : h('div', { className: 'dsc-assets-grid' }, visible.map((asset) => h(AssetThumb, {
            key: asset.promptId,
            asset,
            t,
            onClick: () => openAsset(asset),
            onDelete: () => { setNotice(null); setPendingDelete(asset); },
        }))), pendingDelete !== null
        ? h(ConfirmDialog, {
            t,
            title: t('assetDeleteTitle'),
            body: t('assetDeleteBody', { count: pendingDelete.media.length }),
            detail: pendingDelete.media.map((item) => item.filename).join('、'),
            busy: deleting,
            onConfirm: () => { void confirmDelete(pendingDelete); },
            onCancel: () => setPendingDelete(null),
        })
        : null);
}
/** Modal confirmation for a destructive action (asset deletion). */
function ConfirmDialog(props) {
    return h('div', { className: 'dsc-picker-overlay', onClick: props.onCancel }, h('div', { className: 'dsc-confirm', onClick: (event) => event.stopPropagation() }, h('div', { className: 'dsc-confirm-title' }, props.title), h('div', { className: 'dsc-confirm-body' }, props.body), props.detail !== undefined && props.detail !== ''
        ? h('div', { className: 'dsc-confirm-detail' }, props.detail)
        : null, h('div', { className: 'dsc-confirm-actions' }, h('button', { className: 'dsc-btn', disabled: props.busy, onClick: props.onCancel }, props.t('cancel')), h('button', { className: 'dsc-btn dsc-btn--danger', disabled: props.busy, onClick: props.onConfirm }, props.t('confirmDelete')))));
}
function AssetThumb(props) {
    const first = props.asset.media[0];
    const [broken, setBroken] = useState(false);
    // Deleting is destructive, so the button stays out of the way until the
    // pointer is on the card, and it never triggers the card's own click.
    const trash = h('button', {
        className: 'dsc-asset-trash',
        title: props.t('assetDelete'),
        'aria-label': props.t('assetDelete'),
        onClick: (event) => {
            event.stopPropagation();
            props.onDelete();
        },
    }, '🗑');
    if (first === undefined || broken) {
        return h('div', { className: 'dsc-asset dsc-asset--empty', onClick: props.onClick }, h('div', null, props.t('assetGone')), h('div', { className: 'dsc-meta' }, props.asset.workflowName ?? '—'), first !== undefined ? h('div', { className: 'dsc-meta dsc-asset-file', title: first.filename }, first.filename) : null, trash);
    }
    return h('div', { className: 'dsc-asset', onClick: props.onClick }, first.kind === 'video'
        ? h('video', { src: first.url, controls: true, preload: 'metadata', onClick: (event) => event.stopPropagation() })
        : first.kind === 'audio'
            // Audio cards show a plain note icon + filename (no player inline —
            // an <img> or <audio> here mislabels live files as evicted or squats
            // in the grid); the actual player opens in the lightbox preview.
            ? h('div', { className: 'dsc-asset-audio-icon' }, 
            // Dim waveform bars tiled across the green tile (pure decoration;
            // the speaker glyph stays on top).
            h('svg', { className: 'dsc-asset-audio-icon-wave', 'aria-hidden': 'true' }, h('defs', null, 
            // One horizontal waveform: the pattern tile is as tall as the
            // card (110px) so nothing repeats vertically, and the bars are
            // thin (2px) and dense (6px spacing) for a fine waveform look.
            h('pattern', { id: 'dsc-wave-pattern', width: 64, height: 110, patternUnits: 'userSpaceOnUse' }, h('g', { fill: 'rgba(255,255,255,0.15)' }, h('rect', { x: 0, y: 50, width: 2, height: 10, rx: 1 }), h('rect', { x: 4, y: 44, width: 2, height: 22, rx: 1 }), h('rect', { x: 8, y: 48, width: 2, height: 14, rx: 1 }), h('rect', { x: 12, y: 38, width: 2, height: 34, rx: 1 }), h('rect', { x: 16, y: 46, width: 2, height: 18, rx: 1 }), h('rect', { x: 20, y: 52, width: 2, height: 6, rx: 1 }), h('rect', { x: 24, y: 40, width: 2, height: 30, rx: 1 }), h('rect', { x: 28, y: 48, width: 2, height: 14, rx: 1 }), h('rect', { x: 32, y: 42, width: 2, height: 26, rx: 1 }), h('rect', { x: 36, y: 36, width: 2, height: 38, rx: 1 }), h('rect', { x: 40, y: 47, width: 2, height: 16, rx: 1 }), h('rect', { x: 44, y: 51, width: 2, height: 8, rx: 1 }), h('rect', { x: 48, y: 40, width: 2, height: 30, rx: 1 }), h('rect', { x: 52, y: 45, width: 2, height: 20, rx: 1 }), h('rect', { x: 56, y: 38, width: 2, height: 34, rx: 1 }), h('rect', { x: 60, y: 49, width: 2, height: 12, rx: 1 })))), h('rect', { width: '100%', height: '100%', fill: 'url(#dsc-wave-pattern)' })), h('svg', { className: 'dsc-asset-audio-icon-sym', viewBox: '0 0 24 24', 'aria-hidden': 'true', dangerouslySetInnerHTML: { __html: '<path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>' } }), h('span', { className: 'dsc-asset-audio-icon-name', title: first.filename }, first.filename))
            : h('img', { src: first.url, alt: first.filename, loading: 'lazy', onError: () => setBroken(true) }), h('div', { className: 'dsc-asset-meta' }, props.asset.workflowName ?? '—'), h('div', { className: 'dsc-asset-meta dsc-asset-file', title: first.filename }, first.filename), trash);
}
/**
 * Tab 3: the task center — active tasks (pending / generating) shown as
 * cards with id, status and progress, plus history filtered by the
 * completed / failed / cancelled chips. Polled every 3 seconds.
 */
function QueueTab({ t, onPreview }) {
    const [filter, setFilter] = useState('all');
    const [active, setActive] = useState(null);
    const [history, setHistory] = useState(null);
    const [error, setError] = useState(null);
    const [notice, setNotice] = useState(null);
    const [busy, setBusy] = useState(false);
    const load = async (current) => {
        try {
            const historyStatus = current === 'all' ? 'completed,failed,cancelled' : current;
            const [activeData, historyData] = await Promise.all([
                getJson('/comfyui/jobs?status=pending,in_progress&limit=100'),
                getJson(`/comfyui/jobs?status=${historyStatus}&limit=100`),
            ]);
            if (activeData.ok !== true)
                throw new Error(activeData.error ?? t('queueError'));
            if (historyData.ok !== true)
                throw new Error(historyData.error ?? t('queueError'));
            // Active queue: earliest submitted first (running on top, later joins append below).
            setActive([...(activeData.jobs ?? [])].sort((a, b) => (a.createTime ?? 0) - (b.createTime ?? 0)));
            setHistory(historyData.jobs);
            setError(null);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
    };
    useEffect(() => {
        void load(filter);
        const timer = setInterval(() => void load(filter), 3_000);
        return () => clearInterval(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filter]);
    const act = async (payload) => {
        setBusy(true);
        try {
            const data = (await postJson('/comfyui/jobs/actions', payload));
            if (data.ok !== true)
                throw new Error(data.error ?? 'action failed');
            await load(filter);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
        finally {
            setBusy(false);
        }
    };
    const ingest = async (job) => {
        setBusy(true);
        try {
            const data = await postJson('/comfyui/assets/ingest', { promptId: job.id });
            if (data.ok !== true)
                throw new Error(data.error ?? 'ingest failed');
            const label = data.asset?.workflowName ?? job.workflowName ?? job.id;
            setNotice({ ok: true, text: t('jobIngested', { name: label }) });
            await load(filter);
        }
        catch (cause) {
            setNotice({ ok: false, text: `${t('error')}: ${cause instanceof Error ? cause.message : String(cause)}` });
        }
        finally {
            setBusy(false);
        }
    };
    if (error !== null)
        return h('div', null, h(ErrorNote, { t, message: error }));
    if (active === null || history === null)
        return h('div', { className: 'dsc-meta' }, '…');
    const runningCount = active.filter((job) => job.status === 'in_progress').length;
    const pendingCount = active.filter((job) => job.status === 'pending').length;
    // Preview image sequence over the history list, plus each job's position in it.
    const historyPreviewUrls = history.map(previewUrlOf);
    const previewImages = historyPreviewUrls.filter((url) => url !== null);
    const previewPrefix = [];
    {
        let acc = 0;
        for (const url of historyPreviewUrls) {
            previewPrefix.push(acc);
            if (url !== null)
                acc += 1;
        }
    }
    return h('div', { className: 'dsc-list' }, notice !== null ? h('div', { className: notice.ok ? 'dsc-ok' : 'dsc-err' }, notice.text) : null, h('div', { className: 'dsc-queue-stats' }, h('div', { className: 'dsc-queue-stat' }, h('span', { className: 'dsc-queue-stat-value' }, String(runningCount)), h('span', { className: 'dsc-queue-stat-label' }, t('jobFilterInProgress'))), h('div', { className: 'dsc-queue-stat' }, h('span', { className: 'dsc-queue-stat-value' }, String(pendingCount)), h('span', { className: 'dsc-queue-stat-label' }, t('jobFilterPending'))), h('div', { className: 'dsc-queue-stat' }, h('span', { className: 'dsc-queue-stat-value' }, String(history.length)), h('span', { className: 'dsc-queue-stat-label' }, t('jobFilterLabel')))), h('div', { className: 'dsc-queue-info' }, t('queueLongHint')), h('div', { className: 'dsc-queue-actions' }, h('button', { className: 'dsc-btn', onClick: () => void act({ action: 'clear' }), disabled: busy }, t('jobClearQueue')), h('button', { className: 'dsc-btn', onClick: () => void act({ action: 'clearHistory' }), disabled: busy }, t('jobClearHistory')), h('button', { className: 'dsc-btn', onClick: () => void act({ action: 'free', unloadModels: true, freeMemory: true }), disabled: busy }, t('jobFree'))), h('div', { className: 'dsc-section' }, h('div', { className: 'dsc-section-head' }, h('span', { className: 'dsc-section-title' }, `${t('jobActive')} (${active.length})`)), active.length === 0
        ? h('div', { className: 'dsc-meta' }, t('queueEmpty'))
        : h('div', { className: 'dsc-list' }, active.map((job) => h(JobRow, { key: job.id, job, t, busy, act })))), h('div', { className: 'dsc-section' }, h('div', { className: 'dsc-section-head' }, h('span', { className: 'dsc-section-title' }, `${t('jobFilterLabel')} (${history.length})`), h('div', { className: 'dsc-queue-head' }, JOB_FILTERS.map((item) => h('button', {
        key: item.key,
        className: `dsc-chip${filter === item.key ? ' dsc-chip--active' : ''}`,
        onClick: () => setFilter(item.key),
        disabled: busy,
    }, t(item.label))))), history.length === 0
        ? h('div', { className: 'dsc-meta' }, t('queueEmpty'))
        : h('div', { className: 'dsc-list' }, history.map((job, index) => h(JobRow, {
            key: job.id,
            job,
            t,
            busy,
            act,
            onIngest: job.status === 'completed' ? () => ingest(job) : undefined,
            onPreview: historyPreviewUrls[index] !== null && previewImages.length > 0
                ? () => onPreview(previewImages, previewImages.map(() => 'image'), previewPrefix[index])
                : undefined,
        })))));
}
function jobBadge(status) {
    switch (status) {
        case 'in_progress': return 'dsc-badge--info';
        case 'completed': return 'dsc-badge--ok';
        case 'failed': return 'dsc-badge--danger';
        default: return '';
    }
}
const STATUS_LABELS = {
    pending: 'jobFilterPending',
    in_progress: 'jobFilterInProgress',
    completed: 'jobFilterCompleted',
    failed: 'jobFilterFailed',
    cancelled: 'jobFilterCancelled',
};
/**
 * One task card: a compact row with a status badge, task name + short id,
 * duration (and error/progress for in-flight tasks), and a ⋯ menu with
 * per-state actions. Hover highlights the row. Rendered as a component
 * instance (h(JobRow, ...)) so its hooks stay per-card.
 */
function JobRow(props) {
    const { job, t, busy, act, onPreview, onIngest } = props;
    const [menuOpen, setMenuOpen] = useState(false);
    const menuRef = useRef(null);
    useEffect(() => {
        if (!menuOpen)
            return;
        const onDoc = (event) => {
            if (menuRef.current !== null && !menuRef.current.contains(event.target))
                setMenuOpen(false);
        };
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [menuOpen]);
    const running = job.status === 'in_progress';
    const terminal = job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled';
    const pct = job.progress !== null && job.progress !== undefined && job.progress.max > 0
        ? Math.min(100, Math.round((job.progress.value / job.progress.max) * 100))
        : null;
    const duration = job.executionStartTime !== null && job.executionEndTime !== null
        ? Math.max(0, Math.round(((job.executionEndTime ?? 0) - (job.executionStartTime ?? 0)) / 1000))
        : null;
    const errMsg = job.executionError?.exception_message ?? job.executionError?.message;
    const name = job.workflowName ?? job.workflowId;
    const preview = previewUrlOf(job);
    const close = () => setMenuOpen(false);
    const statusClass = job.status === 'failed' ? ' dsc-job-item--failed' : job.status === 'cancelled' ? ' dsc-job-item--cancelled' : '';
    return h('div', { className: `dsc-job-item${statusClass}` }, preview !== null
        ? h('img', {
            src: preview,
            alt: '',
            loading: 'lazy',
            className: onPreview !== undefined ? 'dsc-job-preview dsc-job-preview--clickable' : 'dsc-job-preview',
            onClick: onPreview,
        })
        : null, h('div', { className: 'dsc-job-main' }, h('div', { className: 'dsc-job-name', title: name ?? undefined }, name !== null && name !== undefined && name !== '' ? name : '—'), h('div', { className: 'dsc-job-mid' }, running && job.progress !== null && job.progress !== undefined
        ? h('div', { className: 'dsc-progress' }, h('div', { className: 'dsc-progress-track' }, h('div', { className: 'dsc-progress-fill', style: { width: `${pct ?? 0}%` } })), h('span', { className: 'dsc-job-progress' }, `${job.progress.value}/${job.progress.max} · ${pct ?? 0}%`))
        : null, h('div', { className: 'dsc-job-mid-right' }, h('span', { className: `dsc-badge dsc-badge--status ${jobBadge(job.status)}` }, t(STATUS_LABELS[job.status] ?? job.status)), h('div', { ref: menuRef, className: 'dsc-job-menu' }, h('button', {
        className: 'dsc-job-menu-btn',
        'aria-label': t('jobMore'),
        onClick: () => setMenuOpen(!menuOpen),
    }, '⋯'), menuOpen ? h('div', { className: 'dsc-job-menu-pop' }, job.status === 'pending'
        ? h('button', { onClick: () => { void act({ action: 'delete', ids: [job.id] }); close(); } }, t('jobDelete'))
        : null, running
        ? h('button', { onClick: () => { void act({ action: 'interrupt', promptId: job.id }); close(); } }, t('jobInterrupt'))
        : null, terminal
        ? h('button', { onClick: () => { void act({ action: 'deleteHistory', ids: [job.id] }); close(); } }, t('jobDelete'))
        : null, terminal
        ? h('button', { onClick: () => { void act({ action: 'rerun', jobId: job.id }); close(); } }, t('jobRerun'))
        : null, terminal
        ? (job.status === 'completed' && onIngest !== undefined
            ? h('button', { onClick: () => { void onIngest(); close(); } }, t('jobIngest'))
            : null)
        : null, terminal
        ? h('button', { onClick: () => { panelStore.setAssetFilter(name ?? ''); panelStore.setTab('assets'); close(); } }, t('jobViewAssets'))
        : null) : null))), h('div', { className: 'dsc-job-bottom' }, h('span', { className: 'dsc-job-duration' }, `${t('jobDuration')} ${duration ?? 0}s`), errMsg !== undefined && errMsg !== null ? h('span', { className: 'dsc-job-error', title: errMsg }, errMsg) : null)));
}

/**
 * The workspace-tab form of the old ComfyUI panel. It keeps the three inner tabs
 * and all their dialogs, but drops the floating window geometry: the preview tab is
 * the frame now. Connection failure stays visible here instead of closing the panel.
 */
export function ComfyUIWorkshop({ t, active = true, chatSessionId }) {
    const tab = usePanelTab();
    const activation = useWorkshopActivation(chatSessionId, 'comfyui');
    const [lightbox, setLightbox] = useState(null);
    const [connection, setConnection] = useState({ status: 'checking' });
    const [refreshKey, setRefreshKey] = useState(0);
    /* Keep the mounted panel state (workflow edits, scroll position, lightbox) when the user
       switches to another preview tab. The explorer already hides the inactive pane with CSS;
       only the first activation mounts the heavy tabs. */
    const [mounted, setMounted] = useState(active);
    const probe = useCallback(() => {
        setConnection({ status: 'checking' });
        let live = true;
        postJson('/comfyui/test', {}).then((payload) => {
            if (!live)
                return;
            setConnection(payload?.ok === true
                ? { status: 'ok', version: payload.version, latencyMs: payload.latencyMs }
                : { status: 'fail', message: payload?.error ?? 'unknown error' });
        }, (cause) => {
            if (live)
                setConnection({ status: 'fail', message: cause instanceof Error ? cause.message : String(cause) });
        });
        return () => { live = false; };
    }, []);
    useEffect(() => active ? probe() : undefined, [active, probe, refreshKey]);
    useEffect(() => { if (active) setMounted(true); }, [active]);
    if (!mounted)
        return null;
    const openPreview = (images, kinds, index) => setLightbox({ images, kinds, index });
    const statusText = connection.status === 'checking'
        ? t('connSummaryChecking')
        : connection.status === 'ok'
            ? t('connSummaryOk', { version: connection.version ?? 'unknown', ms: connection.latencyMs ?? 0 })
            : t('connSummaryFail', { message: connection.message ?? '' });
    const activationLabel = activation.phase === 'error'
        ? translate('workshop.chat.failed')
        : activation.phase === 'ready' && !activation.available
            ? translate('workshop.chat.unavailable')
            : translate('workshop.chat.enable');
    const activationTitle = activation.phase === 'error'
        ? translate('workshop.chat.failed.title', { message: activation.error ?? '' })
        : activation.phase === 'ready' && !activation.available
            ? translate('workshop.chat.unavailable.title')
            : activation.enabled
                ? translate('workshop.chat.disable.title')
                : translate('workshop.chat.enable.title');
    return h('div', { className: 'dsh-ws-comfy' },
        h('header', { className: 'dsh-ws-comfy-head' },
            h('span', { 'aria-hidden': true, className: 'dsh-ws-comfy-mark' }, h(ComfyUIIcon)),
            h('span', { className: 'dsh-ws-comfy-title' }, t('panelTitle')),
            h('span', { className: 'dsh-ws-comfy-spacer' }),
            h('span', { className: 'dsh-ws-comfy-conn', 'data-status': connection.status, title: statusText }, statusText),
            h('button', {
                'aria-busy': activation.busy || activation.phase === 'loading',
                'aria-checked': activation.enabled,
                className: 'dsh-ws-chat-toggle',
                disabled: activation.phase !== 'ready' || !activation.available || activation.busy,
                onClick: () => { void activation.toggle(); },
                role: 'switch',
                title: activationTitle,
                type: 'button',
            },
            h('span', { 'aria-hidden': true, className: 'dsh-ws-chat-switch-track' },
                h('span', { className: 'dsh-ws-chat-switch-thumb' })),
            h('span', { className: 'dsh-ws-chat-toggle-label' }, activationLabel)),
            h('button', {
                className: 'dsh-ws-text-button',
                onClick: () => {
                    setRefreshKey(value => value + 1);
                },
                title: t('refresh'),
                type: 'button',
            }, t('refresh'))),
        h('div', { className: 'dsc-tabs' },
            h(TabButton, { t, active: tab === 'workflows', label: t('tabWorkflows'), onClick: () => panelStore.setTab('workflows') }),
            h(TabButton, { t, active: tab === 'assets', label: t('tabAssets'), onClick: () => panelStore.setTab('assets') }),
            h(TabButton, { t, active: tab === 'queue', label: t('tabQueue'), onClick: () => panelStore.setTab('queue') })),
        h('div', { className: 'dsc-panel-body' },
            h(TabBoundary, { key: `${tab}:${refreshKey}`, t }, tab === 'workflows'
                ? h(WorkflowsTab, {
                    t,
                    onPreview: openPreview,
                    onOpenQueue: () => panelStore.setTab('queue'),
                    onOpenAssets: () => panelStore.setTab('assets'),
                })
                : tab === 'assets'
                    ? h(AssetsTab, { t, onPreview: openPreview })
                    : h(QueueTab, { t, onPreview: openPreview }))),
        lightbox !== null ? h(Lightbox, {
            t,
            images: lightbox.images,
            kinds: lightbox.kinds,
            index: lightbox.index,
            onClose: () => setLightbox(null),
            onIndex: (index) => setLightbox({ images: lightbox.images, kinds: lightbox.kinds, index }),
        }) : null);
}
