import { describe, it, expect } from 'vitest';
import { equip, replaceBrokenArmor, safeToss, safeTossBatch, discard, putInChest, takeFromChest, viewChest, giveToPlayer } from '../../src/agent/library/skills/inventory.js';
describe('inventory exports', () => {
  it.each(['equip', 'replaceBrokenArmor', 'safeToss', 'safeTossBatch', 'discard', 'putInChest', 'takeFromChest', 'viewChest', 'giveToPlayer'])(
    'exports %s as a function', (name) => {
      const mod = { equip, replaceBrokenArmor, safeToss, safeTossBatch, discard, putInChest, takeFromChest, viewChest, giveToPlayer };
      expect(typeof mod[name]).toBe('function');
    }
  );
});
