import { describe, it, expect, vi } from 'vitest';
import Vec3 from 'vec3';
import { isSystemNoise, matchPlayerIntent } from '../../src/agent/intent_router.js';
import { createMockBot } from '../helpers/mock-bot.js';

function makeTestAgent() {
    const bot = createMockBot();
    bot.entity.position = new Vec3(120, 64, -40);
    bot.game = { dimension: 'overworld' };
    bot.health = 16;
    bot.food = 18;
    bot.players = {
        Alice: { entity: { position: new Vec3(100, 64, -40) } },
    };
    bot.inventory.slots = [
        { name: 'iron_ingot', count: 7 },
        { name: 'oak_log', count: 5 },
    ];
    return {
        bot,
        mode_profile: { runtime: 'survivor' },
        actions: { currentActionLabel: 'collectBlock' },
        self_prompter: {
            isStopped: () => false,
            prompt: 'Craft iron armor',
            viewGoals: () => 'Current goal: "Craft iron armor"',
            viewRules: () => 'No persistent rules active.',
            removeRule: vi.fn().mockReturnValue(true),
        },
        long_term_memory: {
            store: vi.fn().mockResolvedValue(undefined),
        },
    };
}

describe('Table-Driven Intent Router (Phase 5 / #41)', () => {
    it('filters out server/system/advancement noise before hitting the LLM', () => {
        expect(isSystemNoise('Server', 'Saving the game...')).toBe(true);
        expect(isSystemNoise('Alice', 'Alice joined the game')).toBe(true);
        expect(isSystemNoise('Alice', 'Alice has made the advancement [Stone Age]')).toBe(true);
        expect(isSystemNoise('Alice', 'Steve was slain by Zombie')).toBe(true);
        expect(isSystemNoise('Alice', 'Hey McGavin where are you?')).toBe(false);

        const agent = makeTestAgent();
        const res = matchPlayerIntent(agent, 'Console', '[Server] Restarting in 10 minutes');
        expect(res.matched).toBe(true);
        expect(res.ignored).toBe(true);
    });

    it('handles instant zero-LLM family queries (location, activity, health, inventory, structure oracle, remember)', async () => {
        const agent = makeTestAgent();

        const loc = matchPlayerIntent(agent, 'Alice', 'Hey where are you?');
        expect(loc.matched).toBe(true);
        expect(loc.intent.name).toBe('query_location');
        expect(loc.intent.reply).toContain('x=120, y=64, z=-40');
        expect(loc.intent.reply).toContain('20 blocks from you');

        const act = matchPlayerIntent(agent, 'Alice', 'What are you doing?');
        expect(act.intent.name).toBe('query_activity');
        expect(act.intent.reply).toContain('Craft iron armor');

        const hp = matchPlayerIntent(agent, 'Alice', "How's your health?");
        expect(hp.intent.name).toBe('query_health');
        expect(hp.intent.reply).toContain('Health: 16/20');

        const inv = matchPlayerIntent(agent, 'Alice', 'Do you have iron ingots?');
        expect(inv.intent.name).toBe('query_inventory_item');
        expect(inv.intent.reply).toContain('7 iron ingot');

        const oracle = matchPlayerIntent(agent, 'Alice', 'Can you find a village?');
        expect(oracle.intent.name).toBe('find_structure');
        expect(oracle.intent.commands).toEqual(['!findStructure("village")']);

        const fact = matchPlayerIntent(agent, 'Alice', 'Remember that our secret base is at 500 64 -200');
        expect(fact.intent.name).toBe('remember_fact');
        await fact.intent.customAction(agent);
        expect(agent.long_term_memory.store).toHaveBeenCalledTimes(1);
    });

    it('supports parallel "Act Now, Chat Warmly" for compound help calls and urgent compound commands', () => {
        const agent = makeTestAgent();

        const help = matchPlayerIntent(agent, 'Alice', 'Come help me please!');
        expect(help.matched).toBe(true);
        expect(help.intent.passToLlm).toBe(true);
        expect(help.intent.commands).toEqual(['!goToPlayer("Alice", 3)']);

        const urgent = matchPlayerIntent(agent, 'Alice', 'Stop your goal and follow me and give me 3 iron ingots');
        expect(urgent.matched).toBe(true);
        expect(urgent.intent.stopSelfPrompter).toBe(true);
        expect(urgent.intent.commands).toContain('!endGoal');
        expect(urgent.intent.commands).toContain('!followPlayer("Alice", 3)');
        expect(urgent.intent.commands).toContain('!givePlayer("Alice", "iron_ingot", 3)');

        // Open-ended conversation falls through cleanly to LLM
        const convo = matchPlayerIntent(agent, 'Alice', "What's your favorite biome in Minecraft?");
        expect(convo.matched).toBe(false);
    });
});
