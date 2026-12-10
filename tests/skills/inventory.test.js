import { describe, it, expect, vi } from 'vitest';
import EventEmitter from 'events';
import Vec3 from 'vec3';

vi.mock('../../src/agent/library/skills/movement.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    goToPlayer: vi.fn().mockResolvedValue(true),
    moveAwayFromEntity: vi.fn().mockResolvedValue(true),
  };
});

import { equip, replaceBrokenArmor, safeToss, safeTossBatch, discard, putInChest, takeFromChest, viewChest, giveToPlayer } from '../../src/agent/library/skills/inventory.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('inventory exports', () => {
  it.each(['equip', 'replaceBrokenArmor', 'safeToss', 'safeTossBatch', 'discard', 'putInChest', 'takeFromChest', 'viewChest', 'giveToPlayer'])(
    'exports %s as a function', (name) => {
      const mod = { equip, replaceBrokenArmor, safeToss, safeTossBatch, discard, putInChest, takeFromChest, viewChest, giveToPlayer };
      expect(typeof mod[name]).toBe('function');
    }
  );
});

describe('giveToPlayer playerCollect self-guard (Phase 2 / #38)', () => {
  it('ignores self-pickup playerCollect events and succeeds when target player collects', async () => {
    const bot = createMockBot();
    const emitter = new EventEmitter();
    bot.username = 'McGavin';
    bot.modes = { isOn: () => false, pause: vi.fn(), unpause: vi.fn() };
    bot.on = emitter.on.bind(emitter);
    bot.off = emitter.off.bind(emitter);
    bot.entity.position = new Vec3(500, 64, 0);
    bot.players = {
      Alice: { entity: { position: new Vec3(503, 64, 0) } },
    };
    bot.lookAt = vi.fn().mockResolvedValue(undefined);
    const ingot = { name: 'iron_ingot', count: 2, type: 265 };
    bot.inventory.items = () => [ingot];
    bot.inventory.slots = [ingot];
    bot.inventory.findInventoryItem = () => ingot;
    bot.blockAt = () => ({ name: 'air' });
    bot.toss = vi.fn().mockResolvedValue(undefined);

    const promise = giveToPlayer(bot, 'iron_ingot', 'Alice', 1);
    await new Promise(r => setTimeout(r, 30));

    // Self-pickup must be ignored (and MUST NOT unregister the listener!)
    emitter.emit('playerCollect', { username: 'McGavin' }, { name: 'iron_ingot' });
    expect(emitter.listenerCount('playerCollect')).toBe(1);

    // Target player collects -> completes cleanly and removes listener
    emitter.emit('playerCollect', { username: 'Alice' }, { name: 'iron_ingot' });
    const ok = await promise;
    expect(ok).toBe(true);
    expect(emitter.listenerCount('playerCollect')).toBe(0);
  });
});
