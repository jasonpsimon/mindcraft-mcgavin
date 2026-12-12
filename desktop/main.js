import crypto from 'node:crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import {
    app,
    BrowserWindow,
    Tray,
    Menu,
    nativeImage,
    ipcMain,
    shell,
    Notification,
} from 'electron';
import { DesktopSecretStore } from './secret_store.js';
import {
    pickAvailablePort,
    isSafeExternalUrl,
    isLocalAppUrl,
    classifyNavigationTarget,
} from './helpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICON_PATH = path.join(__dirname, 'assets/icon.png');
const TRAY_ICON_PATH = path.join(__dirname, 'assets/tray-icon.png');
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');

let mainWindow = null;
let tray = null;
let mindcraftModule = null;
let keysModule = null;
let secretStore = null;
let mindserverPort = null;
let mindserverToken = null;
let isQuitting = false;
let trayNoticeShown = false;

// Enforce single instance — clicking the app icon again focuses the running dashboard
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    app.quit();
} else {
    app.on('second-instance', () => {
        showMainWindow();
    });
}

function showMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
}

async function emergencyStopAllFromTray() {
    if (!mindserverPort) return;
    const base = `http://localhost:${mindserverPort}`;
    const authHeaders = mindserverToken ? { Authorization: `Bearer ${mindserverToken}` } : {};
    try {
        const res = await fetch(`${base}/api/agents`, { headers: authHeaders });
        const data = await res.json();
        const active = (data.agents || []).filter((a) => a.in_game);
        await Promise.allSettled(
            active.map((a) =>
                fetch(`${base}/api/agents/${encodeURIComponent(a.name)}/emergency-stop`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...authHeaders },
                    body: JSON.stringify({ reason: 'tray_emergency_stop' }),
                })
            )
        );
    } catch (err) {
        console.warn('[Desktop] Tray emergency-stop failed:', err.message);
    }
}

async function quitGracefully() {
    if (isQuitting) return;
    isQuitting = true;
    try {
        if (mindcraftModule?.shutdownAll) {
            await mindcraftModule.shutdownAll({ timeoutMs: 5000 });
        }
    } catch (err) {
        console.warn('[Desktop] Error during Mindcraft.shutdownAll:', err.message);
    }
    app.quit();
}

function createTray() {
    try {
        const img = nativeImage.createFromPath(TRAY_ICON_PATH);
        tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
        tray.setToolTip('mindcraft-mcgavin — Companion Control Center');

        const menu = Menu.buildFromTemplate([
            { label: 'Open Companion Dashboard', click: () => showMainWindow() },
            { type: 'separator' },
            { label: 'Emergency Stop All', click: () => emergencyStopAllFromTray() },
            { label: 'Open Data Folder', click: () => shell.openPath(app.getPath('userData')) },
            { type: 'separator' },
            { label: 'Quit mindcraft-mcgavin', click: () => quitGracefully() },
        ]);

        tray.setContextMenu(menu);
        tray.on('click', () => showMainWindow());
        tray.on('double-click', () => showMainWindow());
    } catch (err) {
        console.warn('[Desktop] Could not initialize system tray:', err.message);
    }
}

function createMainWindow(url) {
    const winIcon = nativeImage.createFromPath(ICON_PATH);

    mainWindow = new BrowserWindow({
        width: 1280,
        height: 820,
        minWidth: 960,
        minHeight: 640,
        title: 'mindcraft-mcgavin — Companion Control Center',
        backgroundColor: '#020617',
        icon: winIcon.isEmpty() ? undefined : winIcon,
        autoHideMenuBar: true,
        webPreferences: {
            preload: PRELOAD_PATH,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
        },
    });

    // Attach per-session bearer token ONLY to requests targeting the local MindServer
    if (mindserverToken && mindserverPort) {
        mainWindow.webContents.session.webRequest.onBeforeSendHeaders(
            {
                urls: [
                    `http://localhost:${mindserverPort}/*`,
                    `http://127.0.0.1:${mindserverPort}/*`,
                    `ws://localhost:${mindserverPort}/*`,
                    `ws://127.0.0.1:${mindserverPort}/*`,
                ],
            },
            (details, callback) => {
                details.requestHeaders['Authorization'] = `Bearer ${mindserverToken}`;
                callback({ requestHeaders: details.requestHeaders });
            }
        );
    }

    // Only allow same-origin local MindServer navigations; open http(s) links in OS browser, block everything else
    mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
        const decision = classifyNavigationTarget(targetUrl, mindserverPort);
        if (decision === 'local') {
            return { action: 'allow' };
        }
        if (decision === 'external') {
            shell.openExternal(targetUrl);
        }
        return { action: 'deny' };
    });

    mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
        const decision = classifyNavigationTarget(targetUrl, mindserverPort);
        if (decision === 'local') return;
        event.preventDefault();
        if (decision === 'external') {
            shell.openExternal(targetUrl);
        }
    });

    // Minimize to system tray on window close so companions keep playing in the background
    mainWindow.on('close', (event) => {
        if (!isQuitting && tray) {
            event.preventDefault();
            mainWindow.hide();
            if (!trayNoticeShown && Notification.isSupported()) {
                trayNoticeShown = true;
                new Notification({
                    title: 'mindcraft-mcgavin is still running',
                    body: 'Your Minecraft companion stays online in the system tray. Right-click the tray icon to quit.',
                }).show();
            }
        }
    });

    mainWindow.loadURL(url);
}

function assertLocalIpcSender(event) {
    const senderUrl = event?.senderFrame?.url || '';
    if (!isLocalAppUrl(senderUrl, mindserverPort)) {
        throw new Error('Blocked IPC call from non-local frame');
    }
}

function registerIpcHandlers(dataDir) {
    ipcMain.handle('desktop:get-data-dir', (event) => {
        assertLocalIpcSender(event);
        return dataDir;
    });

    ipcMain.handle('desktop:save-secret', (event, { envKey, value }) => {
        assertLocalIpcSender(event);
        const res = secretStore.saveSecret(envKey, value);
        if (res.saved) {
            process.env[res.key] = String(value).trim();
            keysModule?.setRuntimeKey?.(res.key, String(value).trim());
        } else {
            delete process.env[res.key];
            keysModule?.setRuntimeKey?.(res.key, '');
        }
        return res;
    });

    ipcMain.handle('desktop:delete-secret', (event, { envKey }) => {
        assertLocalIpcSender(event);
        const key = secretStore._validateKeyName(envKey);
        const deleted = secretStore.deleteSecret(key);
        delete process.env[key];
        keysModule?.setRuntimeKey?.(key, '');
        return { deleted };
    });

    ipcMain.handle('desktop:open-data-folder', async (event) => {
        assertLocalIpcSender(event);
        await shell.openPath(dataDir);
        return { ok: true };
    });

    ipcMain.handle('desktop:open-external', async (event, { url }) => {
        assertLocalIpcSender(event);
        if (!isSafeExternalUrl(url)) {
            throw new Error('Blocked unsafe external URL');
        }
        await shell.openExternal(url);
        return { ok: true };
    });
}

async function bootDesktop() {
    // 1. Point Mindcraft at OS-standard writable userData BEFORE importing core modules
    const dataDir = app.getPath('userData');
    process.env.MINDCRAFT_DATA_DIR = dataDir;

    // 2. Hydrate encrypted OS keychain secrets into process.env & keys runtime
    const { safeStorage } = await import('electron');
    secretStore = new DesktopSecretStore({
        filePath: path.join(dataDir, 'secrets.enc.json'),
        safeStorage,
    });

    keysModule = await import('../src/utils/keys.js');
    const hydrated = secretStore.hydrateRuntime({
        envObj: process.env,
        setRuntimeKey: keysModule.setRuntimeKey,
    });
    console.log(`[Desktop] Data dir: ${dataDir} (hydrated ${hydrated} keychain secret(s))`);

    // 3. Boot MindServer on port 18080 (avoiding llama-server's :8080), falling back to ephemeral
    const preferredPort = Number(process.env.MINDCRAFT_DESKTOP_PORT) || 18080;
    const chosenPort = await pickAvailablePort(preferredPort);

    mindserverToken = crypto.randomBytes(32).toString('hex');
    process.env.MINDCRAFT_SERVER_TOKEN = mindserverToken;

    mindcraftModule = await import('../src/mindcraft/mindcraft.js');
    const { getServer } = await import('../src/mindcraft/mindserver.js');
    await mindcraftModule.init(false, chosenPort, false, { authToken: mindserverToken });

    const httpServer = getServer();
    if (httpServer && !httpServer.listening) {
        await new Promise((resolve) => httpServer.once('listening', resolve));
    }
    const addr = httpServer?.address();
    mindserverPort = typeof addr === 'object' && addr ? addr.port : chosenPort;

    // 4. Wire IPC, Tray, and BrowserWindow
    registerIpcHandlers(dataDir);
    createTray();
    createMainWindow(`http://localhost:${mindserverPort}`);
}

app.whenReady().then(bootDesktop).catch((err) => {
    console.error('[Desktop] Fatal boot error:', err);
    quitGracefully();
});

app.on('activate', () => {
    showMainWindow();
});

app.on('before-quit', (event) => {
    if (!isQuitting) {
        event.preventDefault();
        quitGracefully();
    }
});

app.on('window-all-closed', () => {
    // Stay alive in tray if tray initialized; otherwise quit cleanly on non-macOS
    if (!tray && process.platform !== 'darwin') {
        quitGracefully();
    }
});
