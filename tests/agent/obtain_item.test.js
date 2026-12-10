import { describe, it, expect, vi } from 'vitest';
import {
    normalizeItemName,
    expandItemGroup,
    resolveItemSpec,
} from '../../src/agent/planner/item_catalogue.js';
import { obtainItem } from '../../src/agent/planner/obtain_item.js';
import { getBehaviourStack } from '../../src/agent/planner/behaviour_stack.js';
import { ContainerMemory } from '../../src/agent/container_memory.js';
import { createMockBot } from '../helpers/mock-bot.js';

/**
 * Helper: builds an in-memory simulated Minecraft inventory & deterministic skill
 * harness so we can test full multi-tier recursive tech-tree resolution without
 * a live Minecraft server.
 */
function createSimHarness(initialItems = {}) {
    const inv = new Map(Object.entries(initialItems));
    const bot = createMockBot();
    bot.entity.position = { x: 0, y: 64, z: 0 };
    bot.game = { dimension: 'overworld' };
    bot.blockAt = () => ({ name: 'chest' });

    const syncSlots = () => {
        const list = [];
        let slot = 9;
        for (const [name, count] of inv.entries()) {
            if (count > 0) {
                list.push({ name, count, type: slot, slot: slot++ });
            }
        }
        return list;
    };
    bot.inventory.items = syncSlots;
    bot.inventory.slots = [];

    const add = (name, n) => inv.set(name, (inv.get(name) || 0) + n);
    const take = (name, n) => {
        const cur = inv.get(name) || 0;
        if (cur < n) return false;
        inv.set(name, cur - n);
        return true;
    };

    const placedBlocks = new Set();

    const ops = {
        pickupNearbyItems: vi.fn().mockResolvedValue(false),
        withdrawFromContainer: vi.fn().mockResolvedValue(0),
        hasNearbyBlock: vi.fn((_b, name) => placedBlocks.has(name)),
        collectBlocks: vi.fn(async (_b, blockNames, count) => {
            const first = blockNames[0];
            if (first === 'oak_log') add('oak_log', count);
            else if (first === 'stone' || first === 'cobblestone') add('cobblestone', count);
            else if (first === 'coal_ore') add('coal', count);
            else if (first === 'iron_ore') add('raw_iron', count);
            else if (first === 'diamond_ore') add('diamond', count);
            else return false;
            return true;
        }),
        craftRecipe: vi.fn(async (_b, itemName, batches) => {
            if (itemName === 'oak_planks') {
                if (!take('oak_log', batches)) return false;
                add('oak_planks', batches * 4);
                return true;
            }
            if (itemName === 'stick') {
                if (!take('oak_planks', batches * 2)) return false;
                add('stick', batches * 4);
                return true;
            }
            if (itemName === 'crafting_table') {
                if (!take('oak_planks', batches * 4)) return false;
                add('crafting_table', batches);
                placedBlocks.add('crafting_table');
                return true;
            }
            if (itemName === 'wooden_pickaxe') {
                if (!take('oak_planks', 3 * batches) || !take('stick', 2 * batches)) return false;
                add('wooden_pickaxe', batches);
                return true;
            }
            if (itemName === 'stone_pickaxe') {
                if (!take('cobblestone', 3 * batches) || !take('stick', 2 * batches)) return false;
                add('stone_pickaxe', batches);
                return true;
            }
            if (itemName === 'furnace') {
                if (!take('cobblestone', 8 * batches)) return false;
                add('furnace', batches);
                placedBlocks.add('furnace');
                return true;
            }
            if (itemName === 'iron_pickaxe') {
                if (!take('iron_ingot', 3 * batches) || !take('stick', 2 * batches)) return false;
                add('iron_pickaxe', batches);
                return true;
            }
            return false;
        }),
        smeltItem: vi.fn(async (_b, inputName, count) => {
            if (inputName === 'raw_iron') {
                const coalNeeded = Math.ceil(count / 8);
                const planksNeeded = Math.ceil(count / 1.5);
                if ((inv.get('coal') || 0) >= coalNeeded) {
                    if (!take('raw_iron', count) || !take('coal', coalNeeded)) return false;
                } else if ((inv.get('oak_planks') || 0) >= planksNeeded) {
                    if (!take('raw_iron', count) || !take('oak_planks', planksNeeded)) return false;
                } else {
                    return false;
                }
                add('iron_ingot', count);
                return true;
            }
            return false;
        }),
        huntMobs: vi.fn().mockResolvedValue(false),
        getVanillaRecipes: vi.fn().mockReturnValue(null),
    };

    return { bot, inv, ops, add };
}

describe('ItemCatalogue (declarative rules & normalization)', () => {
    it('normalizes aliases and expands generic item groups', () => {
        expect(normalizeItemName('wood')).toBe('log');
        expect(normalizeItemName('plank')).toBe('planks');
        expect(normalizeItemName('cobble')).toBe('cobblestone');
        expect(expandItemGroup('log')).toContain('oak_log');
        expect(expandItemGroup('log')).toContain('spruce_log');
        expect(expandItemGroup('fuel')).toContain('coal');
        expect(expandItemGroup('fuel')).toContain('charcoal');

        const pick = resolveItemSpec('iron_pickaxe');
        expect(pick?.strategy).toBe('craft');
        expect(pick?.spec?.needsTable).toBe(true);
        expect(pick?.spec?.ingredients).toEqual({ iron_ingot: 3, stick: 2 });
    });
});

describe('obtainItem (Phase 1 deterministic recursive executor)', () => {
    it('resolves full iron_pickaxe tech tree from empty inventory with ZERO LLM calls', async () => {
        const { bot, inv, ops } = createSimHarness({});
        const containerMemory = new ContainerMemory('test-empty', { persist: false });

        const res = await obtainItem(bot, 'iron_pickaxe', 1, { ops, containerMemory });

        expect(res.ok).toBe(true);
        expect(res.count).toBe(1);
        expect(inv.get('iron_pickaxe')).toBe(1);
        expect(inv.get('wooden_pickaxe')).toBeGreaterThanOrEqual(1);
        expect(inv.get('stone_pickaxe')).toBeGreaterThanOrEqual(1);
        // BehaviourStack must unwind completely after completion
        expect(getBehaviourStack(bot).depth()).toBe(0);
    });

    it('withdraws from known ContainerMemory chest before mining/smelting', async () => {
        const { bot, inv, ops, add } = createSimHarness({});
        const containerMemory = new ContainerMemory('test-chest', { persist: false });
        containerMemory.record(bot, { name: 'chest', position: { x: 4, y: 64, z: 0 } }, [
            { name: 'iron_ingot', count: 5 },
        ]);

        ops.withdrawFromContainer = vi.fn(async (_b, _entry, itemName, count) => {
            add(itemName, count);
            return count;
        });

        const res = await obtainItem(bot, 'iron_ingot', 3, { ops, containerMemory });

        expect(res.ok).toBe(true);
        expect(inv.get('iron_ingot')).toBe(3);
        expect(ops.withdrawFromContainer).toHaveBeenCalledTimes(1);
        expect(ops.smeltItem).not.toHaveBeenCalled();
        expect(ops.collectBlocks).not.toHaveBeenCalled();
    });

    it('uses nearby ground drops shortcut before crafting or mining', async () => {
        const { bot, inv, ops, add } = createSimHarness({});
        const containerMemory = new ContainerMemory('test-drop', { persist: false });
        // Place a matching dropped cobblestone entity nearby so Stage 2 triggers
        bot.entities = {
            101: {
                name: 'item',
                position: { x: 2, y: 64, z: 0 },
                metadata: [{ itemId: 4, itemCount: 4 }],
            },
        };

        ops.pickupNearbyItems = vi.fn(async () => {
            add('cobblestone', 4);
            return true;
        });

        const res = await obtainItem(bot, 'cobblestone', 4, { ops, containerMemory });
        expect(res.ok).toBe(true);
        expect(inv.get('cobblestone')).toBe(4);
        expect(ops.collectBlocks).not.toHaveBeenCalled();
    });

    it('aborts cleanly on AbortSignal and unwinds BehaviourStack', async () => {
        const { bot, ops } = createSimHarness({});
        const containerMemory = new ContainerMemory('test-abort', { persist: false });
        const ac = new AbortController();
        ac.abort();

        const res = await obtainItem(bot, 'iron_pickaxe', 1, {
            ops,
            containerMemory,
            signal: ac.signal,
        });

        expect(res.ok).toBe(false);
        expect(res.reason).toBe('interrupted');
        expect(getBehaviourStack(bot).depth()).toBe(0);
    });
});
