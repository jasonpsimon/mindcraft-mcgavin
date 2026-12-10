import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockObtainItem = vi.fn();

vi.mock('../../src/agent/planner/obtain_item.js', () => ({
    obtainItem: (...args) => mockObtainItem(...args),
}));

import { ModeProfile } from '../../src/agent/mode_profile.js';
import { createMockBot } from '../helpers/mock-bot.js';

function createTestAgent(inventoryItems = []) {
    const bot = createMockBot();
    bot.inventory.items = () => inventoryItems;
    bot.inventory.slots = [];
    const sp = {
        start: vi.fn(),
        stop: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        isStopped: vi.fn().mockReturnValue(true),
        isPaused: vi.fn().mockReturnValue(false),
        stoppedReason: null,
    };
    const agent = {
        name: '__vitest_det_survivor__',
        bot,
        self_prompter: sp,
        prompter: { profile: {} },
    };
    return { agent, bot, sp };
}

describe('ModeProfile deterministic survivor execution (Phase 1 / #37)', () => {
    beforeEach(() => {
        mockObtainItem.mockReset();
    });

    it('runs structured SEED_LADDER entries via obtainItem with ZERO self_prompter.start calls', async () => {
        const items = [];
        const { agent, sp } = createTestAgent(items);
        const mp = new ModeProfile(agent, 'survivor');
        mp._survivorLoaded = true;
        mp._persistSurvivorQueue = vi.fn();
        mp.survivorQueue = [
            { goal: 'Gather 4 oak logs', predicate: { has: 'log', min: 4 }, source: 'seed' },
            { goal: 'Craft stone pickaxe', predicate: { has: 'stone_pickaxe', min: 1 }, source: 'seed' },
        ];
        mp.headIndex = 0;

        mockObtainItem
            .mockImplementationOnce(async () => {
                items.push({ name: 'oak_log', count: 4 });
                return { ok: true, count: 4, steps: ['mine:oak_log'] };
            })
            .mockImplementationOnce(async () => {
                items.push({ name: 'stone_pickaxe', count: 1 });
                return { ok: true, count: 1, steps: ['craft:stone_pickaxe'] };
            });

        mp._survivorTick();
        // Let the chained promises settle
        await new Promise(r => setTimeout(r, 25));

        expect(mockObtainItem).toHaveBeenCalledTimes(2);
        expect(mockObtainItem.mock.calls[0][1]).toBe('log');
        expect(mockObtainItem.mock.calls[0][2]).toBe(4);
        expect(mockObtainItem.mock.calls[1][1]).toBe('stone_pickaxe');
        expect(mp.headIndex).toBe(2);
        expect(sp.start).not.toHaveBeenCalled();
    });

    it('escalates to LLM self_prompter after 2 deterministic failures on the same head', async () => {
        const { agent, sp } = createTestAgent([]);
        const mp = new ModeProfile(agent, 'survivor');
        mp._survivorLoaded = true;
        mp._persistSurvivorQueue = vi.fn();
        mp.survivorQueue = [
            { goal: 'Mine diamonds', predicate: { has: 'diamond', min: 3 }, source: 'seed' },
        ];
        mp.headIndex = 0;

        mockObtainItem.mockResolvedValue({ ok: false, count: 0, reason: 'no_ore_nearby', steps: [] });

        // Attempt 1 fails -> stays deterministic, no LLM escalation yet
        mp._survivorTick();
        await new Promise(r => setTimeout(r, 15));
        expect(mockObtainItem).toHaveBeenCalledTimes(1);
        expect(sp.start).not.toHaveBeenCalled();

        // Attempt 2 fails -> escalates to self_prompter.start
        mp._survivorTick();
        await new Promise(r => setTimeout(r, 15));
        expect(mockObtainItem).toHaveBeenCalledTimes(2);
        expect(sp.start).toHaveBeenCalledTimes(1);
        expect(sp.start).toHaveBeenCalledWith('Mine diamonds');
    });

    it('aborts in-flight deterministic obtainItem when manual !goal is inserted', async () => {
        const { agent, sp } = createTestAgent([]);
        const mp = new ModeProfile(agent, 'survivor');
        mp._survivorLoaded = true;
        mp._persistSurvivorQueue = vi.fn();
        mp.survivorQueue = [
            { goal: 'Gather 4 oak logs', predicate: { has: 'log', min: 4 }, source: 'seed' },
        ];
        mp.headIndex = 0;

        let capturedSignal = null;
        mockObtainItem.mockImplementation((_bot, _item, _min, opts) => {
            capturedSignal = opts?.signal;
            return new Promise(() => {}); // stays in-flight
        });

        mp._survivorTick();
        await new Promise(r => setTimeout(r, 10));
        expect(capturedSignal).not.toBeNull();
        expect(capturedSignal.aborted).toBe(false);

        const res = mp.manualSurvivorInsert('Build a small bridge across the river');
        expect(res.ok).toBe(true);
        expect(capturedSignal.aborted).toBe(true);
        expect(sp.start).toHaveBeenCalledWith('Build a small bridge across the river');
    });
});
