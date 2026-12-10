import { describe, it, expect } from 'vitest';
import { BehaviourStack, getBehaviourStack, getBehaviourProtectedItems } from '../../src/agent/planner/behaviour_stack.js';
import { getDiscardSuggestions } from '../../src/utils/inventory_utils.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('BehaviourStack (AltoClef scoped protection)', () => {
    it('pushes, queries, and pops frames cleanly', () => {
        const stack = new BehaviourStack();
        expect(stack.depth()).toBe(0);

        stack.push({ protectItems: ['iron_pickaxe', 'iron_ingot', 'stick'] });
        stack.push({ protectItems: ['raw_iron', 'stone_pickaxe'] });
        expect(stack.depth()).toBe(2);

        const items = stack.getProtectedItems();
        expect(items.has('iron_pickaxe')).toBe(true);
        expect(items.has('raw_iron')).toBe(true);
        expect(items.has('stone_pickaxe')).toBe(true);

        stack.pop();
        expect(stack.depth()).toBe(1);
        expect(stack.getProtectedItems().has('raw_iron')).toBe(false);
        expect(stack.getProtectedItems().has('iron_pickaxe')).toBe(true);

        stack.pop();
        expect(stack.depth()).toBe(0);
    });

    it('always pops frame in withFrame even when callback throws', async () => {
        const stack = new BehaviourStack();
        await expect(
            stack.withFrame({ protectItems: ['cobblestone', 'coal'] }, async () => {
                expect(stack.getProtectedItems().has('cobblestone')).toBe(true);
                throw new Error('boom');
            })
        ).rejects.toThrow('boom');

        expect(stack.depth()).toBe(0);
        expect(stack.getProtectedItems().size).toBe(0);
    });

    it('protects active planner materials from inventory_utils discard suggestions', async () => {
        const bot = createMockBot();
        // Fill enough junk/excess dirt and cobblestone slots to trigger discard suggestions
        const items = [];
        for (let i = 0; i < 6; i++) {
            items.push({ name: 'dirt', count: 64, type: 3, slot: 9 + i });
        }
        items.push({ name: 'cobblestone', count: 64, type: 4, slot: 15 });
        items.push({ name: 'cobblestone', count: 64, type: 4, slot: 16 });
        items.push({ name: 'cobblestone', count: 64, type: 4, slot: 17 });
        items.push({ name: 'rotten_flesh', count: 16, type: 367, slot: 18 });
        bot.inventory.items = () => items;
        bot.inventory.slots = items;

        // Without BehaviourStack protection, rotten_flesh & dirt are junk and get suggested
        const before = getDiscardSuggestions(bot, 10);
        expect(before.suggestions.some(s => s.name === 'rotten_flesh')).toBe(true);
        expect(before.suggestions.some(s => s.name === 'dirt')).toBe(true);

        // With active BehaviourStack frame protecting rotten_flesh & dirt, they are skipped
        const stack = getBehaviourStack(bot);
        await stack.withFrame({ protectItems: ['rotten_flesh', 'dirt'] }, async () => {
            expect(getBehaviourProtectedItems(bot).has('rotten_flesh')).toBe(true);
            const during = getDiscardSuggestions(bot, 10);
            expect(during.suggestions.some(s => s.name === 'rotten_flesh')).toBe(false);
            expect(during.suggestions.some(s => s.name === 'dirt')).toBe(false);
        });

        // After frame pops, protection is released
        expect(getBehaviourProtectedItems(bot).size).toBe(0);
    });
});
