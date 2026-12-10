'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Sandboxed preload bridge exposed to the shared React UI as `window.mindcraftDesktop`.
 * Strictly limits renderer capabilities to safe IPC actions — zero Node/fs exposure.
 */
contextBridge.exposeInMainWorld('mindcraftDesktop', {
    isDesktop: true,
    platform: process.platform,
    getDataDir: () => ipcRenderer.invoke('desktop:get-data-dir'),
    saveSecret: (envKey, value) => ipcRenderer.invoke('desktop:save-secret', { envKey, value }),
    deleteSecret: (envKey) => ipcRenderer.invoke('desktop:delete-secret', { envKey }),
    openDataFolder: () => ipcRenderer.invoke('desktop:open-data-folder'),
    openExternal: (url) => ipcRenderer.invoke('desktop:open-external', { url }),
});
