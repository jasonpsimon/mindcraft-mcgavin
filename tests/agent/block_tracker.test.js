import { describe, it, expect, vi } from 'vitest';
import EventEmitter from 'events';
import Vec3 from 'vec3';
import { BlockTracker, hookBlockTracker } from '../../src/agent/block_tracker.js';
import { getNearestBlock } from '../../src/agent/library/world.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('BlockTracker (AltoClef demand-driven spatial block index, Phase 3 / #39)', () => {
    it('ref-counts tracked types, caps positions per type, and updates incrementally on blockUpdate', () => {
        const bot = createMockBot();
        const emitter = new EventEmitter();
        bot.on = emitter.on.bind(emitter);
        bot.entity.position = new Vec3(0, 64, 0);
        bot.game = { dimension: 'overworld' };

        const tracker = new BlockTracker({ maxPerType: 3 });
        tracker.track('iron_ore');
        tracker.track('iron_ore');
        expect(tracker.isTracked('iron_ore')).toBe(true);

        // Add 4 positions -> cap of 3 retains closest 3
        tracker.addPosition(bot, 'iron_ore', new Vec3(50, 16, 0));
        tracker.addPosition(bot, 'iron_ore', new Vec3(5, 16, 0));
        tracker.addPosition(bot, 'iron_ore', new Vec3(10, 16, 0));
        tracker.addPosition(bot, 'iron_ore', new Vec3(2, 16, 0));
        expect(tracker.count(bot, 'iron_ore')).toBe(3);

        // Ref-count decrement to 1 keeps cache intact; decrement to 0 clears it
        tracker.untrack('iron_ore');
        expect(tracker.isTracked('iron_ore')).toBe(true);
        expect(tracker.count(bot, 'iron_ore')).toBe(3);

        tracker.untrack('iron_ore');
        expect(tracker.isTracked('iron_ore')).toBe(false);
        expect(tracker.count(bot, 'iron_ore')).toBe(0);
    });

    it('lazily evicts stale positions on getNearest and serves world.getNearestBlock without findBlocks()', () => {
        const bot = createMockBot();
        const emitter = new EventEmitter();
        bot.on = emitter.on.bind(emitter);
        bot.entity.position = new Vec3(0, 64, 0);
        bot.game = { dimension: 'overworld' };
        bot.findBlocks = vi.fn().mockReturnValue([]);

        const tracker = hookBlockTracker(bot, ['crafting_table']);
        // Simulate two crafting tables placed via blockUpdate
        emitter.emit('blockUpdate', { name: 'air', position: new Vec3(3, 64, 0) }, { name: 'crafting_table', position: new Vec3(3, 64, 0) });
        emitter.emit('blockUpdate', { name: 'air', position: new Vec3(10, 64, 0) }, { name: 'crafting_table', position: new Vec3(10, 64, 0) });

        // First table at (3,64,0) was broken without an event; second at (10,64,0) is still live
        bot.blockAt = (pos) => {
            if (pos.x === 3) return { name: 'air', position: pos };
            if (pos.x === 10) return { name: 'crafting_table', position: pos };
            return { name: 'air', position: pos };
        };

        const found = getNearestBlock(bot, 'crafting_table', 32);
        expect(found).not.toBeNull();
        expect(found.position.x).toBe(10);
        // Served straight from BlockTracker cache — zero findBlocks scans!
        expect(bot.findBlocks).not.toHaveBeenCalled();
        // Stale entry at (3,64,0) was lazily evicted
        expect(tracker.count(bot, 'crafting_table')).toBe(1);
    });
});
