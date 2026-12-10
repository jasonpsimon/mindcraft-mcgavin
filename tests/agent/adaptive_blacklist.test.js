import { describe, it, expect, vi } from 'vitest';
import Vec3 from 'vec3';
import {
    AdaptiveBlockBlacklist,
    selectWithHysteresis,
} from '../../src/agent/planner/adaptive_blacklist.js';
import { initModes } from '../../src/agent/modes.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('AdaptiveBlockBlacklist & 2x Target Hysteresis (Phase 2 / #38)', () => {
    it('blacklists failed blocks and auto-unblacklists on closer distance, pickaxe upgrade, or TTL expiry', () => {
        const bot = createMockBot();
        bot.entity.position = new Vec3(0, 64, 0);
        bot.inventory.slots = [{ name: 'wooden_pickaxe', count: 1 }];

        const bl = new AdaptiveBlockBlacklist({ baseTtlMs: 10000 });
        const target = new Vec3(10, 64, 0); // distSq = 100

        bl.recordFailure(bot, target, 1000);
        expect(bl.isBlacklisted(bot, target, 2000)).toBe(true);

        // Moving slightly closer (distSq = 64, not < 50) stays blacklisted
        bot.entity.position = new Vec3(2, 64, 0);
        expect(bl.isBlacklisted(bot, target, 2000)).toBe(true);

        // Moving significantly closer (distSq = 25 < 100 * 0.5) auto-unblacklists
        bot.entity.position = new Vec3(5, 64, 0);
        expect(bl.isBlacklisted(bot, target, 2000)).toBe(false);

        // Re-blacklist and test pickaxe tier upgrade auto-unblacklist
        bot.entity.position = new Vec3(0, 64, 0);
        bl.recordFailure(bot, target, 3000);
        expect(bl.isBlacklisted(bot, target, 4000)).toBe(true);
        bot.inventory.slots = [{ name: 'iron_pickaxe', count: 1 }];
        expect(bl.isBlacklisted(bot, target, 4000)).toBe(false);

        // Re-blacklist and test TTL expiry
        bl.recordFailure(bot, target, 5000);
        expect(bl.isBlacklisted(bot, target, 14999)).toBe(true);
        expect(bl.isBlacklisted(bot, target, 15000)).toBe(false);
    });

    it('applies 2x distance hysteresis (distSq < prevDistSq / 4) to stop target oscillation', () => {
        const botPos = new Vec3(0, 64, 0);
        const prev = { name: 'oak_log', position: new Vec3(10, 64, 0) }; // distSq = 100
        const slightlyCloser = { name: 'oak_log', position: new Vec3(6, 64, 0) }; // distSq = 36 (>= 25)
        const muchCloser = { name: 'oak_log', position: new Vec3(4, 64, 0) }; // distSq = 16 (< 25)

        // 6 blocks vs 10 blocks is NOT >2x closer -> stick to previous target
        expect(selectWithHysteresis(botPos, [slightlyCloser, prev], prev.position)).toBe(prev);

        // 4 blocks vs 10 blocks IS >2x closer -> switch to muchCloser
        expect(selectWithHysteresis(botPos, [muchCloser, prev], prev.position)).toBe(muchCloser);
    });
});

describe('Dual-Axis Stuck Detection in modes.js unstuck (Phase 2 / #38)', () => {
    function setupUnstuckMode() {
        const bot = createMockBot();
        bot.entity.position = new Vec3(100, 64, 100);
        bot.autoEat = { isEating: false };
        bot.targetDigBlock = null;
        bot.blockAt = vi.fn().mockReturnValue({ name: 'stone' });
        bot.chat = vi.fn();

        const agent = {
            bot,
            isIdle: () => false,
            actions: { runAction: vi.fn().mockResolvedValue({ message: 'ok' }), stop: vi.fn(), currentActionLabel: 'test' },
            self_prompter: { isActive: () => false, stopLoop: vi.fn(), shouldInterrupt: () => false, resume: vi.fn() },
            handleMessage: vi.fn(),
            openChat: vi.fn(),
            cleanKill: vi.fn(),
            prompter: {
                getInitModes: () => ({
                    self_preservation: false,
                    unstuck: true,
                    cowardice: false,
                    self_defense: false,
                    hunting: false,
                    item_collecting: false,
                    torch_placing: false,
                    elbow_room: false,
                    idle_staring: false,
                    cheat: false,
                }),
            },
        };
        initModes(agent);
        // Reset internal unstuck state cleanly via pause/unpause
        bot.modes.pause('unstuck');
        bot.modes.unpause('unstuck');
        return { agent, bot };
    }

    it('pauses stuck_time accumulation while eating or drinking a potion', async () => {
        vi.useFakeTimers();
        try {
            const { agent, bot } = setupUnstuckMode();
            await bot.modes.update();

            // Advance 25s (> max_stuck_time 20s) while eating -> must NOT trigger unstuck
            bot.autoEat.isEating = true;
            vi.advanceTimersByTime(25000);
            await bot.modes.update();
            expect(agent.actions.runAction).not.toHaveBeenCalled();

            // Advance another 25s while drinking potion -> must NOT trigger unstuck
            bot.autoEat.isEating = false;
            bot._potionDrinking = true;
            vi.advanceTimersByTime(25000);
            await bot.modes.update();
            expect(agent.actions.runAction).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not reset stuck_time when targetDigBlock flickers without breaking the block to air, and resets once broken', async () => {
        vi.useFakeTimers();
        try {
            const { agent, bot } = setupUnstuckMode();
            const digPos = new Vec3(101, 64, 100);
            bot.targetDigBlock = { name: 'stone', position: digPos };

            // Tick 1: prime location & prev_dig_pos
            await bot.modes.update();

            // Tick 2 (+15s): dig flickers to null, block at digPos is STILL stone
            bot.targetDigBlock = null;
            bot.blockAt = vi.fn().mockReturnValue({ name: 'stone' });
            vi.advanceTimersByTime(15000);
            await bot.modes.update();
            expect(agent.actions.runAction).not.toHaveBeenCalled();

            // Tick 3 (+10s -> total 25s > 20s): block STILL stone -> unstuck fires!
            vi.advanceTimersByTime(10000);
            await bot.modes.update();
            expect(agent.actions.runAction).toHaveBeenCalledTimes(1);

            // Reset and test real dig progress: block becomes air at 15s -> resets timer
            agent.actions.runAction.mockClear();
            bot.modes.pause('unstuck');
            bot.modes.unpause('unstuck');
            bot.targetDigBlock = { name: 'stone', position: digPos };
            bot.blockAt = vi.fn().mockReturnValue({ name: 'stone' });
            await bot.modes.update();

            vi.advanceTimersByTime(15000);
            bot.blockAt = vi.fn().mockReturnValue({ name: 'air' });
            await bot.modes.update(); // resets stuck_time = 0

            bot.blockAt = vi.fn().mockReturnValue({ name: 'stone' });
            vi.advanceTimersByTime(15000);
            await bot.modes.update(); // only 15s elapsed since reset -> does NOT trigger
            expect(agent.actions.runAction).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });
});
