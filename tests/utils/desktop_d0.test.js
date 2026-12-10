import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

import {
    getDataDir,
    resolveDataPath,
    resolveBotDir,
    resolveTelemetryPath,
    resolveKeysPath,
    resolveProtectedZonesPath,
} from '../../src/utils/paths.js';
import { reloadKeys, setRuntimeKey, clearRuntimeKeys, getKey, hasKey } from '../../src/utils/keys.js';
import { ContainerMemory } from '../../src/agent/container_memory.js';
import { loadPlayerStructures } from '../../src/agent/library/skills/zones.js';
import { VisionInterpreter } from '../../src/agent/vision/vision_interpreter.js';
import * as Mindcraft from '../../src/mindcraft/mindcraft.js';
import { getServer } from '../../src/mindcraft/mindserver.js';

describe('Phase D0 — Desktop Runtime & Packaging Prep', () => {
    const origDataDir = process.env.MINDCRAFT_DATA_DIR;
    let tmpDir;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mindcraft-d0-'));
        delete process.env.MINDCRAFT_DATA_DIR;
        clearRuntimeKeys();
    });

    afterEach(() => {
        if (origDataDir === undefined) {
            delete process.env.MINDCRAFT_DATA_DIR;
        } else {
            process.env.MINDCRAFT_DATA_DIR = origDataDir;
        }
        clearRuntimeKeys();
        reloadKeys();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    describe('src/utils/paths.js (APP_DATA_DIR resolver)', () => {
        it('defaults to process.cwd() when MINDCRAFT_DATA_DIR is unset or blank', () => {
            expect(getDataDir()).toBe(process.cwd());
            process.env.MINDCRAFT_DATA_DIR = '   ';
            expect(getDataDir()).toBe(process.cwd());
        });

        it('resolves all writable subdirectories under MINDCRAFT_DATA_DIR when set', () => {
            process.env.MINDCRAFT_DATA_DIR = tmpDir;
            expect(getDataDir()).toBe(path.resolve(tmpDir));
            expect(resolveDataPath('bots', 'TestBot')).toBe(path.join(tmpDir, 'bots', 'TestBot'));
            expect(resolveBotDir('TestBot', 'memory.json')).toBe(path.join(tmpDir, 'bots', 'TestBot', 'memory.json'));
            expect(resolveKeysPath()).toBe(path.join(tmpDir, 'keys.json'));
            expect(resolveProtectedZonesPath()).toBe(path.join(tmpDir, 'player_structures.json'));
        });

        it('sanitizes agentName traversal segments in resolveBotDir', () => {
            process.env.MINDCRAFT_DATA_DIR = tmpDir;
            const resolved = resolveBotDir('../evil/bot', 'memory.json');
            expect(resolved.startsWith(path.join(tmpDir, 'bots') + path.sep)).toBe(true);
            expect(resolveBotDir('..', 'memory.json')).toBe(path.join(tmpDir, 'bots', 'default', 'memory.json'));
        });

        it('resolves telemetry paths cleanly without double-nesting data/ and preserves absolute paths', () => {
            process.env.MINDCRAFT_DATA_DIR = tmpDir;
            expect(resolveTelemetryPath('state-stream.jsonl')).toBe(path.join(tmpDir, 'data', 'state-stream.jsonl'));
            expect(resolveTelemetryPath('data/state-stream.jsonl')).toBe(path.join(tmpDir, 'data', 'state-stream.jsonl'));
            expect(resolveTelemetryPath('./data/path-stream.jsonl')).toBe(path.join(tmpDir, 'data', 'path-stream.jsonl'));
            const abs = path.join(tmpDir, 'custom', 'trace.jsonl');
            expect(resolveTelemetryPath(abs)).toBe(abs);
            expect(resolveDataPath(abs)).toBe(abs);
        });
    });

    describe('Runtime integration with MINDCRAFT_DATA_DIR', () => {
        it('loads keys.json from MINDCRAFT_DATA_DIR and gives runtime keychain keys highest precedence', () => {
            process.env.MINDCRAFT_DATA_DIR = tmpDir;
            fs.writeFileSync(path.join(tmpDir, 'keys.json'), JSON.stringify({ TEST_API_KEY: 'from-file' }));
            reloadKeys();
            expect(getKey('TEST_API_KEY')).toBe('from-file');
            expect(hasKey('TEST_API_KEY')).toBe('from-file');

            setRuntimeKey('TEST_API_KEY', 'from-keychain');
            expect(getKey('TEST_API_KEY')).toBe('from-keychain');

            setRuntimeKey('TEST_API_KEY', '');
            expect(getKey('TEST_API_KEY')).toBe('from-file');
        });

        it('persists ContainerMemory inside MINDCRAFT_DATA_DIR/bots/<name>/containers.json', () => {
            process.env.MINDCRAFT_DATA_DIR = tmpDir;
            const cm = new ContainerMemory('DesktopBot');
            expect(cm.filePath).toBe(path.join(tmpDir, 'bots', 'DesktopBot', 'containers.json'));
            cm.save();
            expect(fs.existsSync(cm.filePath)).toBe(true);
        });

        it('loads player_structures.json from MINDCRAFT_DATA_DIR', () => {
            process.env.MINDCRAFT_DATA_DIR = tmpDir;
            fs.writeFileSync(
                path.join(tmpDir, 'player_structures.json'),
                JSON.stringify({
                    structures: [{ name: 'FamilyBase', x: 100, z: -50, radius: 40 }],
                })
            );
            const bot = { protectedZones: [] };
            const count = loadPlayerStructures(bot);
            expect(count).toBe(1);
            expect(bot.protectedZones[0]).toMatchObject({ name: 'FamilyBase', type: 'structure', x: 100, z: -50, radius: 40 });
        });
    });

    describe('Optional native vision addons (VisionInterpreter)', () => {
        it('does not touch native cameraLoader when allow_vision is false', async () => {
            process.env.MINDCRAFT_DATA_DIR = tmpDir;
            const cameraLoader = vi.fn();
            const agent = {
                name: 'NoVisionBot',
                bot: {},
                prompter: { vision_model: {} },
            };
            const viInst = new VisionInterpreter(agent, false, { cameraLoader });
            expect(viInst.fp).toBe(path.join(tmpDir, 'bots', 'NoVisionBot', 'screenshots'));
            expect(cameraLoader).not.toHaveBeenCalled();
            const reply = await viInst.lookAtPosition(0, 64, 0);
            expect(reply).toContain('Vision is disabled');
        });

        it('degrades gracefully when optional native camera dependencies are missing', async () => {
            process.env.MINDCRAFT_DATA_DIR = tmpDir;
            const cameraLoader = vi.fn().mockRejectedValue(new Error("Cannot find package 'node-canvas-webgl'"));
            const agent = {
                name: 'MissingCanvasBot',
                bot: { players: {} },
                prompter: { vision_model: { sendVisionRequest: vi.fn() } },
            };
            const viInst = new VisionInterpreter(agent, true, { cameraLoader });
            const reply = await viInst.lookAtPosition(10, 64, 10);
            expect(cameraLoader).toHaveBeenCalledTimes(1);
            expect(reply).toContain('Vision camera is unavailable');
            expect(reply).toContain('node-canvas-webgl');
        });
    });

    describe('Graceful Mindcraft.shutdownAll() & closeMindServer()', () => {
        it('cleanly initializes and shuts down MindServer without exiting the process', async () => {
            await Mindcraft.init(false, 0, false);
            expect(Mindcraft.isInitialized()).toBe(true);
            expect(getServer()).not.toBeNull();

            await Mindcraft.shutdownAll({ timeoutMs: 1000 });
            expect(Mindcraft.isInitialized()).toBe(false);
            expect(getServer()).toBeNull();
        });
    });
});
