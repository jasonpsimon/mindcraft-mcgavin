import net from 'node:net';

/**
 * Check if `preferredPort` is free on localhost; if busy, fall back to an
 * OS-assigned ephemeral port so the desktop app never collides with local
 * LLM servers (e.g., llama-server on :8080) or another local service.
 */
export function pickAvailablePort(preferredPort = 18080, host = '127.0.0.1') {
    const tryBind = (port) =>
        new Promise((resolve, reject) => {
            const srv = net.createServer();
            srv.unref();
            srv.once('error', reject);
            srv.listen(port, host, () => {
                const addr = srv.address();
                const chosen = typeof addr === 'object' && addr ? addr.port : port;
                srv.close(() => resolve(chosen));
            });
        });

    return tryBind(preferredPort).catch(() => tryBind(0));
}

/**
 * Only allow `http:` and `https:` URLs to be handed to `shell.openExternal`.
 * Prevents `file://`, `javascript:`, or custom protocol injection from renderer.
 */
export function isSafeExternalUrl(rawUrl) {
    try {
        const parsed = new URL(String(rawUrl || ''));
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
        return false;
    }
}

export function isLocalAppUrl(rawUrl, allowedPort) {
    try {
        const parsed = new URL(String(rawUrl || ''));
        if (parsed.protocol !== 'http:') return false;
        const isLoopback =
            parsed.hostname === 'localhost' ||
            parsed.hostname === '127.0.0.1' ||
            parsed.hostname === '[::1]';
        return isLoopback && Number(parsed.port) === Number(allowedPort);
    } catch {
        return false;
    }
}

/**
 * Classify a renderer navigation or window.open target:
 * - 'local': same local MindServer HTTP origin (allowed inside Electron)
 * - 'external': safe http/https URL (blocked inside Electron, handed to OS browser)
 * - 'block': anything else (file://, data:, javascript:, custom schemes — blocked completely)
 */
export function classifyNavigationTarget(rawUrl, allowedPort) {
    if (isLocalAppUrl(rawUrl, allowedPort)) return 'local';
    if (isSafeExternalUrl(rawUrl)) return 'external';
    return 'block';
}
