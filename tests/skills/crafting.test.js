import { describe, it, expect, vi } from 'vitest';
import minecraftData from 'minecraft-data';

const realMc = minecraftData('1.20.1');

vi.mock('../../src/utils/mcdata.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getItemId: (name) => realMc.itemsByName[name]?.id ?? null,
    getItemName: (id) => realMc.items[id]?.name ?? null,
    getBlockId: (name) => realMc.blocksByName[name]?.id ?? null,
    getBlockName: (id) => realMc.blocks[id]?.name ?? null,
    getItemCraftingRecipes: (name) => {
      const item = realMc.itemsByName[name];
      if (!item) return null;
      const raw = realMc.recipes[item.id];
      if (!raw || raw.length === 0) return null;
      return raw.map((r) => {
        const ingredients = {};
        if (r.inShape) {
          for (const row of r.inShape) {
            for (const id of row) {
              if (id != null) {
                const n = realMc.items[id]?.name;
                if (n) ingredients[n] = (ingredients[n] || 0) + 1;
              }
            }
          }
        } else if (r.ingredients) {
          for (const id of r.ingredients) {
            const n = realMc.items[id]?.name;
            if (n) ingredients[n] = (ingredients[n] || 0) + 1;
          }
        }
        return [ingredients, { craftedCount: r.result?.count || 1 }];
      });
    },
  };
});

import { craftRecipe, smeltItem, clearNearestFurnace } from '../../src/agent/library/skills/crafting.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('craftRecipe', () => {
  it('is a function', () => {
    expect(typeof craftRecipe).toBe('function');
  });

  it('logs error when item unknown', async () => {
    const bot = createMockBot();
    bot.recipesFor = vi.fn().mockReturnValue([]);
    await craftRecipe(bot, 'nonexistent_item_xyz');
    expect(bot.output).toContain('nonexistent_item_xyz');
  });

  it('reports exact missing ingredients (Voyager failedCraftFeedback) when materials are short', async () => {
    const bot = createMockBot();
    const stickSlot = { name: 'stick', count: 1, type: realMc.itemsByName.stick.id };
    bot.inventory.items = () => [stickSlot];
    bot.inventory.slots = [stickSlot];
    bot.recipesFor = vi.fn().mockReturnValue([]);
    bot.findBlock = vi.fn().mockReturnValue({ name: 'crafting_table', position: { x: 1, y: 64, z: 0 } });
    bot.findBlocks = vi.fn().mockReturnValue([{ x: 1, y: 64, z: 0 }]);
    bot.blockAt = vi.fn().mockReturnValue({ name: 'crafting_table', position: { x: 1, y: 64, z: 0 } });
    const ok = await craftRecipe(bot, 'iron_pickaxe', 1);
    expect(ok).toBe(false);
    expect(bot.output).toContain('You need:');
    expect(bot.output).toContain('3 more iron_ingot');
    expect(bot.output).toContain('1 more stick');
  });
});

describe('smeltItem', () => {
  it('is a function', () => {
    expect(typeof smeltItem).toBe('function');
  });

  it('always closes opened furnace window even when fuel is missing', async () => {
    const bot = createMockBot();
    const fakeFurnace = {
      fuelItem: () => null,
      inputItem: () => null,
      outputItem: () => null,
      close: vi.fn(),
    };
    const furnacePos = { x: 0, y: 64, z: 1, distanceTo: () => 1 };
    const furnaceBlock = { name: 'furnace', position: furnacePos };
    bot.findBlock = vi.fn().mockReturnValue(furnaceBlock);
    bot.findBlocks = vi.fn().mockReturnValue([furnacePos]);
    bot.blockAt = vi.fn().mockReturnValue(furnaceBlock);
    bot.entity.position = { x: 0, y: 64, z: 0, distanceTo: () => 1 };
    bot.openFurnace = vi.fn().mockResolvedValue(fakeFurnace);
    bot.closeWindow = vi.fn().mockResolvedValue(undefined);
    bot.inventory.items = () => [{ name: 'raw_iron', count: 2, type: realMc.itemsByName.raw_iron.id }];

    const ok = await smeltItem(bot, 'raw_iron', 2);
    expect(ok).toBe(false);
    expect(bot.closeWindow).toHaveBeenCalledWith(fakeFurnace);
  });
});

describe('clearNearestFurnace', () => {
  it('is a function', () => {
    expect(typeof clearNearestFurnace).toBe('function');
  });
});
