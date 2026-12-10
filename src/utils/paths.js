import path from 'path';

/**
 * Central writable data-directory resolver for mindcraft-mcgavin (Phase D0).
 *
 * When running inside a read-only packaged desktop bundle (Linux AppImage,
 * macOS .app, Windows Program Files), the desktop shell sets
 * `MINDCRAFT_DATA_DIR` to the OS user-data directory (e.g.
 * `~/.config/mindcraft-mcgavin`, `%APPDATA%\mindcraft-mcgavin`, or
 * `~/Library/Application Support/mindcraft-mcgavin`).
 *
 * In CLI / server / test mode (env unset), this resolves to `process.cwd()`,
 * preserving 100% backwards compatibility with existing deployments.
 */

export function getDataDir() {
    const raw = process.env.MINDCRAFT_DATA_DIR;
    if (typeof raw === 'string' && raw.trim().length > 0) {
        return path.resolve(raw.trim());
    }
    return process.cwd();
}

export function resolveDataPath(...segments) {
    if (segments.length === 1 && typeof segments[0] === 'string' && path.isAbsolute(segments[0])) {
        return segments[0];
    }
    return path.join(getDataDir(), ...segments);
}

/**
 * Resolve a path inside `<dataDir>/bots/<agentName>/...`.
 * Strips path separators and traversal segments from `agentName`.
 */
export function resolveBotDir(agentName, ...segments) {
    const raw = (agentName && typeof agentName === 'string') ? agentName.trim() : 'default';
    const safeName = raw.replace(/[/\\]/g, '_').replace(/^\.+$/, 'default') || 'default';
    return resolveDataPath('bots', safeName, ...segments);
}

/**
 * Resolve a telemetry / observability sink path inside `<dataDir>/data/...`.
 * - Absolute paths are returned unchanged.
 * - Relative paths already prefixed with `data/` (or `data\`) resolve directly
 *   against `getDataDir()` without double-nesting.
 * - Bare filenames resolve inside `<dataDir>/data/<filename>`.
 */
export function resolveTelemetryPath(filenameOrPath) {
    if (typeof filenameOrPath !== 'string' || filenameOrPath.length === 0) {
        return resolveDataPath('data');
    }
    if (path.isAbsolute(filenameOrPath)) {
        return filenameOrPath;
    }
    const normalized = filenameOrPath.replace(/^\.[\\/]/, '');
    if (normalized === 'data' || normalized.startsWith('data/') || normalized.startsWith('data\\')) {
        return resolveDataPath(normalized);
    }
    return resolveDataPath('data', normalized);
}

export function resolveKeysPath() {
    return resolveDataPath('keys.json');
}

export function resolveProtectedZonesPath() {
    return resolveDataPath('player_structures.json');
}
