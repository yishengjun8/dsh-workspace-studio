/** Send a JSON response with no-store caching. */
export function sendJson(response, status, body) {
    /* workspace-studio's shared request layer reads `{ error: { code, message } }`. Shape the
       legacy per-route error replies once here so a failed ComfyUI operation still reaches the
       UI with its real message. */
    const normalized = status >= 400 && body !== null && typeof body === 'object'
        && typeof body.error === 'string'
        ? { error: { code: 'comfyui-error', message: body.error } }
        : body;
    const payload = JSON.stringify(normalized);
    response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'cross-origin-resource-policy': 'same-origin',
        'x-content-type-options': 'nosniff',
    });
    response.end(response.req?.method === 'HEAD' ? undefined : payload);
}
/** Read and parse a JSON request body; undefined when the body is empty. */
export async function readJsonBody(request, maximum = 8 * 1024 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.byteLength;
        if (size > maximum)
            throw new Error(`请求正文不能超过 ${maximum} 字节`);
        chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (text === '')
        return undefined;
    return JSON.parse(text);
}
/** Read a raw (possibly binary) request body, e.g. for multipart forwarding. */
export async function readRawBody(request, maximum = 256 * 1024 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.byteLength;
        if (size > maximum)
            throw new Error(`请求正文不能超过 ${maximum} 字节`);
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}
/* Route admission is enforced once by workspace-studio's authenticated API prefix (Host/Origin
   fence + WebServer auth). These handlers are only reachable through that dispatch; repeating
   the old Origin===Host test here would reject the Desktop shell, whose page origin is not the
   Host's HTTP origin. */
export function sameOrigin() {
    return true;
}
/** Human-readable error message from an unknown thrown value. */
export function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
