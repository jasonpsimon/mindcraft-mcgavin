import { describe, it, expect, vi } from 'vitest';
import Vec3 from 'vec3';
import {
    runHygieneWatchdog,
    canAutoSleepNow,
    findSafeBedFootprint,
    evaluateAutoCraftNeeds,
} from '../../src/agent/survival/maintenance.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('Zero-LLM Survival Maintenance Loops (Phase 4 / #40)', () => {
    it('runHygieneWatchdog releases stuck sneak, closes abandoned windows, clears cursor, and upgrades armor', async () => {
        const bot = createMockBot();
        bot.controlState = { sneak: true };
        bot.setControlState = vi.fn();
        bot.currentWindow = { id: 2, title: 'Chest' };
        bot.closeWindow = vi.fn().mockResolvedValue(undefined);
        bot.inventory.selectedItem = { name: 'cobblestone', count: 3 };
        bot.inventory.firstEmptyInventorySlot = () => 20;
        bot.putAway = vi.fn().mockResolvedValue(undefined);

        const diamondChest = { name: 'diamond_chestplate', count: 1 };
        const leatherHelmet = { name: 'leather_helmet', count: 1 };
        bot.inventory.slots = [];
        bot.inventory.slots[5] = { name: 'iron_helmet', count: 1 };      // already better than leather
        bot.inventory.slots[6] = { name: 'iron_chestplate', count: 1 };  // worse than diamond
        bot.inventory.items = () => [diamondChest, leatherHelmet];
        bot.equip = vi.fn().mockResolvedValue(undefined);

        const actions = await runHygieneWatchdog(bot);

        expect(actions).toContain('release_sneak');
        expect(actions).toContain('close_abandoned_window');
        expect(actions).toContain('clear_cursor_item');
        expect(actions).toContain('equip:diamond_chestplate');
        expect(actions).not.toContain('equip:leather_helmet');
        expect(bot.setControlState).toHaveBeenCalledWith('sneak', false);
        expect(bot.closeWindow).toHaveBeenCalledWith(bot.currentWindow);
        expect(bot.putAway).toHaveBeenCalledWith(20);
        expect(bot.equip).toHaveBeenCalledWith(diamondChest, 'torso');
    });

    it('canAutoSleepNow enforces night, overworld, protected zones, hostiles, and bed availability; findSafeBedFootprint locates 3x2x1 flat spot', () => {
        const bot = createMockBot();
        bot.entity.position = new Vec3(400, 64, 400);
        bot.game = { dimension: 'overworld' };
        bot.time = { timeOfDay: 14000 }; // night
        bot.inventory.slots = [{ name: 'white_bed', count: 1 }];

        expect(canAutoSleepNow(bot, { isInProtectedZone: () => false, hasNearbyHostile: () => false }).ok).toBe(true);
        expect(canAutoSleepNow(bot, { isInProtectedZone: () => true }).reason).toBe('inside_protected_zone');
        expect(canAutoSleepNow(bot, { hasNearbyHostile: () => true }).reason).toBe('hostiles_nearby');

        bot.time.timeOfDay = 6000;
        expect(canAutoSleepNow(bot).reason).toBe('daytime');

        bot.time.timeOfDay = 14000;
        bot.game.dimension = 'minecraft:the_nether';
        expect(canAutoSleepNow(bot).ok).toBe(false);

        // Flat solid floor at y=63 with air at y=64,65
        bot.blockAt = (p) => ({ name: p.y <= 63 ? 'grass_block' : 'air', position: p });
        const fp = findSafeBedFootprint(bot, () => false);
        expect(fp).not.toBeNull();
        expect(fp.footPos.x).toBe(fp.headPos.x + 1);
    });

    it('evaluateAutoCraftNeeds recommends sticks, torches, and furnace smelting deterministically', () => {
        const bot = createMockBot();

        // Planks >= 4, sticks < 8 -> craft sticks
        bot.inventory.slots = [{ name: 'oak_planks', count: 8 }, { name: 'stick', count: 2 }];
        expect(evaluateAutoCraftNeeds(bot)).toEqual({ action: 'craft', item: 'stick', count: 1 });

        // Enough sticks, coal >= 1, torches < 16 -> craft torches
        bot.inventory.slots = [
            { name: 'oak_planks', count: 8 },
            { name: 'stick', count: 12 },
            { name: 'coal', count: 4 },
        ];
        expect(evaluateAutoCraftNeeds(bot)).toEqual({ action: 'craft', item: 'torch', count: 1 });

        // Enough sticks & torches, raw_iron + fuel + nearby furnace -> smelt raw_iron
        bot.inventory.slots = [
            { name: 'stick', count: 12 },
            { name: 'torch', count: 24 },
            { name: 'coal', count: 4 },
            { name: 'raw_iron', count: 5 },
        ];
        expect(evaluateAutoCraftNeeds(bot, { hasNearbyFurnace: true })).toEqual({
            action: 'smelt',
            item: 'raw_iron',
            count: 5,
        });
        expect(evaluateAutoCraftNeeds(bot, { hasNearbyFurnace: false })).toBeNull();
    });
});
