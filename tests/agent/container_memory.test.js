import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ContainerMemory } from '../../src/agent/container_memory.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('ContainerMemory (AltoClef persistent container tracking)', () => {
    const tempDirs = [];

    afterEach(() => {
        for (const dir of tempDirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    function makeTempFile() {
        const dir = mkdtempSync(join(tmpdir(), 'container-mem-test-'));
        tempDirs.push(dir);
        return join(dir, 'containers.json');
    }

    it('records chest snapshots, finds nearest matching container, and persists across reload', () => {
        const filePath = makeTempFile();
        const bot = createMockBot();
        bot.entity.position = { x: 0, y: 64, z: 0 };
        bot.game = { dimension: 'overworld' };
        bot.blockAt = () => ({ name: 'chest' });

        const mem = new ContainerMemory('tester', { filePath });
        mem.record(bot, { name: 'chest', position: { x: 30, y: 64, z: 0 } }, [
            { name: 'iron_ingot', count: 12 },
        ]);
        mem.record(bot, { name: 'barrel', position: { x: 10, y: 64, z: 0 } }, [
            { name: 'iron_ingot', count: 4 },
            { name: 'coal', count: 16 },
        ]);

        // Reload from disk in a fresh instance
        const reloaded = new ContainerMemory('tester', { filePath });
        const found = reloaded.findNearestWithItem(bot, 'iron_ingot', 48);
        expect(found).not.toBeNull();
        expect(found.entry.x).toBe(10);
        expect(found.entry.type).toBe('barrel');
        expect(found.available).toBe(4);

        const summary = reloaded.getContextSummary(bot);
        expect(summary).toContain('Known chests:');
        expect(summary).toContain('barrel(10,64,0)');
        expect(summary).toContain('iron_ingot:4');
    });

    it('lazily evicts entries when loaded chunk reveals container was broken, but keeps unloaded chunks', () => {
        const filePath = makeTempFile();
        const bot = createMockBot();
        bot.entity.position = { x: 0, y: 64, z: 0 };
        bot.game = { dimension: 'overworld' };

        const mem = new ContainerMemory('tester', { filePath });
        mem.record(bot, { name: 'chest', position: { x: 5, y: 64, z: 0 } }, [
            { name: 'diamond', count: 3 },
        ]);
        mem.record(bot, { name: 'chest', position: { x: 20, y: 64, z: 0 } }, [
            { name: 'diamond', count: 2 },
        ]);

        // (5,64,0) is loaded and now air (broken); (20,64,0) is unloaded (returns null)
        bot.blockAt = (pos) => {
            if (pos.x === 5) return { name: 'air' };
            return null;
        };

        const found = mem.findNearestWithItem(bot, 'diamond', 48);
        expect(found).not.toBeNull();
        expect(found.entry.x).toBe(20);
        expect(mem.count()).toBe(1);
    });

    it('tracks ender_chest separately from overworld containers', () => {
        const filePath = makeTempFile();
        const bot = createMockBot();
        bot.game = { dimension: 'the_nether' };

        const mem = new ContainerMemory('tester', { filePath });
        mem.record(bot, { name: 'ender_chest', position: { x: 1, y: 64, z: 1 } }, [
            { name: 'obsidian', count: 10 },
        ]);

        expect(mem.count()).toBe(0);
        expect(mem.enderChest.items.obsidian).toBe(10);
    });
});
