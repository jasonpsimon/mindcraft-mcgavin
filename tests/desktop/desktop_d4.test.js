import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Phase D4 — Cross-Platform Packaging & Release Workflow Contract', () => {
    const repoRoot = process.cwd();

    it('root package.json defines version, description, and desktop build scripts', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
        expect(typeof pkg.version).toBe('string');
        expect(pkg.version).toMatch(/^\d+\.\d+\.\d+/);
        expect(typeof pkg.description).toBe('string');
        expect(pkg.scripts['desktop:build:linux']).toContain('build_desktop.mjs --linux');
        expect(pkg.scripts['desktop:build:win']).toContain('build_desktop.mjs --win');
        expect(pkg.scripts['desktop:build:mac']).toContain('build_desktop.mjs --mac');
        expect(pkg.optionalDependencies).toHaveProperty('canvas');
        expect(pkg.optionalDependencies).toHaveProperty('node-canvas-webgl');
    });

    it('desktop/electron-builder.yml configures AppImage, Windows NSIS/portable, macOS DMG, and asar: false', () => {
        const yml = fs.readFileSync(path.join(repoRoot, 'desktop/electron-builder.yml'), 'utf8');
        expect(yml).toContain('asar: false');
        expect(yml).toContain('main: desktop/main.js');
        expect(yml).toContain('target: AppImage');
        expect(yml).toContain('target: nsis');
        expect(yml).toContain('target: portable');
        expect(yml).toContain('target: dmg');
        expect(yml).toContain('!node_modules/canvas/**');
        expect(yml).toContain('!node_modules/node-canvas-webgl/**');
        expect(yml).toContain('bots/execTemplate.js');
        expect(yml).toContain('bots/lintTemplate.js');
    });

    it('desktop/package.json includes electron and electron-builder devDependencies', () => {
        const dPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'desktop/package.json'), 'utf8'));
        expect(dPkg.main).toBe('main.js');
        expect(dPkg.devDependencies).toHaveProperty('electron');
        expect(dPkg.devDependencies).toHaveProperty('electron-builder');
    });

    it('GitHub Actions release-desktop.yml builds Linux, Windows, and macOS installers on v* tags and manual dispatch', () => {
        const wfPath = path.join(repoRoot, 'desktop/ci/release-desktop.yml');
        expect(fs.existsSync(wfPath)).toBe(true);
        const wf = fs.readFileSync(wfPath, 'utf8');
        expect(wf).toContain('workflow_dispatch');
        expect(wf).toContain('"v*"');
        expect(wf).toContain('ubuntu-latest');
        expect(wf).toContain('windows-latest');
        expect(wf).toContain('macos-latest');
        expect(wf).toContain('desktop:build:linux');
        expect(wf).toContain('desktop:build:win');
        expect(wf).toContain('desktop:build:mac');
        expect(wf).toContain('npm install --omit=optional');
        expect(wf).toContain('softprops/action-gh-release');
    });
});
