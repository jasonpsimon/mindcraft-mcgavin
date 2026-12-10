import { describe, it, expect, vi } from 'vitest';
import Vec3 from 'vec3';
import { expandBlockFamily } from '../../src/agent/library/skills/_shared.js';
import { collectBlock, breakBlockAt, placeBlock, pickupNearbyItems, autoBreakStuckPlant } from '../../src/agent/library/skills/blocks.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('expandBlockFamily', () => {
  it('returns array with requested type first', () => {
    const result = expandBlockFamily('oak_log');
    expect(result[0]).toBe('oak_log');
    expect(result.length).toBeGreaterThan(1);
  });

  it('includes all log variants for any log type', () => {
    const result = expandBlockFamily('spruce_log');
    expect(result).toContain('oak_log');
    expect(result).toContain('birch_log');
  });

  it('returns single-element array for unknown type', () => {
    const result = expandBlockFamily('stone');
    expect(result).toEqual(['stone']);
  });
});

describe('blocks exports', () => {
  it.each(['collectBlock', 'breakBlockAt', 'placeBlock', 'pickupNearbyItems', 'autoBreakStuckPlant'])(
    'exports %s as a function', (name) => {
      const mod = { collectBlock, breakBlockAt, placeBlock, pickupNearbyItems, autoBreakStuckPlant };
      expect(typeof mod[name]).toBe('function');
    }
  );
});

describe('placeBlock (Voyager timeout-but-placed confirmation)', () => {
  it('confirms placement when bot.placeBlock throws blockUpdate timeout but item count decremented', async () => {
    const bot = createMockBot();
    bot.modes = { isOn: () => false };
    let count = 4;
    bot.inventory.items = () => (count > 0 ? [{ name: 'cobblestone', count, type: 4 }] : []);
    bot.inventory.findInventoryItem = () => (count > 0 ? { name: 'cobblestone', count, type: 4 } : null);
    // Place outside the 250-block protected spawn zone
    bot.entity.position = new Vec3(500, 64, 0);
    bot.inventory.slots = [{ name: 'cobblestone', count, type: 4 }];
    bot.blockAt = (pos) => {
      if (pos.x === 502 && pos.y === 64 && pos.z === 0) {
        return { name: 'air', position: pos };
      }
      if (pos.x === 502 && pos.y === 63 && pos.z === 0) {
        return { name: 'dirt', position: pos };
      }
      return { name: 'air', position: pos };
    };
    bot.equip = vi.fn().mockResolvedValue(undefined);
    bot.placeBlock = vi.fn().mockImplementation(async () => {
      // Simulate server placing block (decrementing inventory) while client misses blockUpdate ack
      count -= 1;
      bot.inventory.slots = count > 0 ? [{ name: 'cobblestone', count, type: 4 }] : [];
      throw new Error('Event blockUpdate:(502, 64, 0) did not fire within timeout of 5000ms');
    });

    const ok = await placeBlock(bot, 'cobblestone', 502, 64, 0);
    expect(ok).toBe(true);
    expect(bot.placeBlock).toHaveBeenCalledTimes(1);
  });
});
