import { describe, it, expect, vi } from 'vitest';
import EventEmitter from 'events';
import {
    hookInventoryFreshness,
    isInventoryStale,
    markInventoryStale,
    markInventoryFresh,
} from '../../src/agent/inventory_freshness.js';
import { ModeProfile } from '../../src/agent/mode_profile.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('InventoryFreshness Gate (Phase 2 / #38)', () => {
    it('blocks ModeProfile._evaluatePredicate after death until inventory sync completes', () => {
        const bot = createMockBot();
        const emitter = new EventEmitter();
        const clientEmitter = new EventEmitter();
        const invEmitter = new EventEmitter();

        bot.on = emitter.on.bind(emitter);
        bot.emit = emitter.emit.bind(emitter);
        bot._client = clientEmitter;
        bot.inventory.on = invEmitter.on.bind(invEmitter);
        bot.inventory.slots = [{ name: 'iron_pickaxe', count: 1 }];

        hookInventoryFreshness(bot, { fallbackMs: 10000 });

        const agent = {
            name: '__vitest_freshness__',
            bot,
            self_prompter: { isStopped: () => true, start: vi.fn() },
            prompter: { profile: {} },
        };
        const mp = new ModeProfile(agent, 'survivor');

        // Fresh inventory evaluates predicate normally
        expect(isInventoryStale(bot)).toBe(false);
        expect(mp._evaluatePredicate({ has: 'iron_pickaxe', min: 1 })).toBe(true);

        // Death marks inventory stale — predicate must NOT falsely pass on stale slots
        emitter.emit('death');
        expect(isInventoryStale(bot)).toBe(true);
        expect(mp._evaluatePredicate({ has: 'iron_pickaxe', min: 1 })).toBe(false);

        // Server window_items sync clears stale state (with post-death empty inventory)
        bot.inventory.slots = [];
        clientEmitter.emit('window_items', { windowId: 0 });
        expect(isInventoryStale(bot)).toBe(false);
        expect(mp._evaluatePredicate({ has: 'iron_pickaxe', min: 1 })).toBe(false);

        // Once bot legitimately re-acquires item, predicate evaluates true
        bot.inventory.slots = [{ name: 'iron_pickaxe', count: 1 }];
        expect(mp._evaluatePredicate({ has: 'iron_pickaxe', min: 1 })).toBe(true);

        markInventoryFresh(bot, 'cleanup');
    });

    it('clears stale gate automatically after safety fallback timeout', async () => {
        const bot = createMockBot();
        markInventoryStale(bot, 'death', 25);
        expect(isInventoryStale(bot)).toBe(true);

        await new Promise(r => setTimeout(r, 45));
        expect(isInventoryStale(bot)).toBe(false);
    });
});
