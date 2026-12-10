/**
 * Cross-platform Desktop App packager wrapper (Phase D4).
 *
 * Ensures the shared Vite + React UI is built into `src/mindcraft/public/`
 * and invokes `electron-builder` from the repository root with
 * `desktop/electron-builder.yml`.
 *
 * Usage:
 *   node desktop/scripts/build_desktop.mjs --linux
 *   node desktop/scripts/build_desktop.mjs --win
 *   node desktop/scripts/build_desktop.mjs --mac
 *   node desktop/scripts/build_desktop.mjs --dir
 */

import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const UI_BUNDLE = path.join(REPO_ROOT, 'src/mindcraft/public/ui-assets/app.js');
const BUILDER_CONFIG = path.join(REPO_ROOT, 'desktop/electron-builder.yml');
const ELECTRON_PKG_JSON = path.join(REPO_ROOT, 'desktop/node_modules/electron/package.json');

const passArgs = process.argv.slice(2);
if (passArgs.length === 0) {
    console.error('Usage: node desktop/scripts/build_desktop.mjs <--linux|--win|--mac|--dir> [extra electron-builder flags]');
    process.exit(1);
}

// 1. Ensure compiled UI bundle exists
if (!fs.existsSync(UI_BUNDLE)) {
    console.log('[DesktopBuild] UI bundle missing — running npm run ui:build...');
    const uiBuild = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'ui:build'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
    });
    if (uiBuild.status !== 0) {
        process.exit(uiBuild.status || 1);
    }
}

// 2. Read Electron version from desktop/node_modules/electron so electron-builder
//    does not need electron installed in root node_modules.
let electronVersion = '35.0.0';
try {
    const pkg = JSON.parse(fs.readFileSync(ELECTRON_PKG_JSON, 'utf8'));
    if (pkg.version) electronVersion = pkg.version;
} catch {
    console.warn(`[DesktopBuild] desktop/node_modules/electron not found — using fallback electronVersion=${electronVersion}`);
}

const builderBin = path.join(
    REPO_ROOT,
    'desktop/node_modules/.bin',
    process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder'
);

if (!fs.existsSync(builderBin)) {
    console.error('[DesktopBuild] electron-builder not found in desktop/node_modules. Run `npm run desktop:install` first.');
    process.exit(1);
}

const childEnv = { ...process.env };
// GitHub Actions passes unset secrets as empty strings; electron-builder treats
// an empty CSC_LINK as a file path (resolving to cwd and failing on macOS).
if (!childEnv.CSC_LINK || !childEnv.CSC_LINK.trim()) {
    delete childEnv.CSC_LINK;
    delete childEnv.CSC_KEY_PASSWORD;
    childEnv.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
}

const args = [
    '--config',
    BUILDER_CONFIG,
    `-c.electronVersion=${electronVersion}`,
    ...(!childEnv.CSC_LINK ? ['-c.mac.identity=null'] : []),
    '--publish',
    'never',
    ...passArgs,
];

console.log(`[DesktopBuild] Running electron-builder (${passArgs.join(' ')}, electron=${electronVersion})...`);
const res = spawnSync(builderBin, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: childEnv,
});

process.exit(res.status ?? 1);
