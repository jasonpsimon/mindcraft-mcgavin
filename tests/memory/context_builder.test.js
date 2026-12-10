import { describe, it, expect } from 'vitest';
import { ContextBuilder } from '../../src/memory/context_builder.js';
import { strictFormat } from '../../src/utils/text.js';

describe('ContextBuilder (Phase 0: KV-cache static prefix & no duplicate turns)', () => {
    const profile = {
        name: 'McGavin',
        context_rules: 'RULES: Stay safe and mine iron.',
    };

    it('keeps systemPrompt byte-for-byte identical across turns with changing dynamic state', () => {
        const cb = new ContextBuilder({ maxTokens: 4096 });

        const build1 = cb.build({
            botName: 'McGavin',
            profile,
            goal: 'Mine 16 iron',
            goalQueue: ['Craft iron pickaxe'],
            action: 'Collecting oak_log',
            deltaState: 'Pos: (10, 64, -20) HP: 20/20',
            nearbyBlocks: 'oak_log, stone',
            poiContext: 'Known POIs: village at (100, 64, 50)',
            commandDocs: '!collectBlocks: collect blocks',
            episodicMemory: 'Relevant memories:\n[2m ago] Mined iron',
            longTermMemory: 'Long-term knowledge:\n[place|1h ago] Base at 0,64,0',
            turns: [{ role: 'user', content: 'Hey McGavin!' }],
            isSelfPrompting: false,
        });

        const build2 = cb.build({
            botName: 'McGavin',
            profile,
            goal: 'Craft diamond sword',
            goalQueue: [],
            action: 'Idle',
            deltaState: 'Pos: (-50, -54, 120) HP: 14/20',
            nearbyBlocks: 'deepslate_diamond_ore, deepslate',
            poiContext: '',
            commandDocs: '!craftRecipe: craft an item',
            episodicMemory: '',
            longTermMemory: '',
            turns: [
                { role: 'user', content: 'Hey McGavin!' },
                { role: 'assistant', content: 'Hi there!' },
                { role: 'user', content: 'Can you craft a sword?' },
            ],
            isSelfPrompting: false,
        });

        expect(build1.systemPrompt).toBe(build2.systemPrompt);
        expect(build1.systemPrompt).not.toContain('Conversation:');
        expect(build1.systemPrompt).not.toContain('Mine 16 iron');
        expect(build1.systemPrompt).not.toContain('oak_log');
    });

    it('does not duplicate conversation turns inside systemPrompt or dynamicContext', () => {
        const cb = new ContextBuilder({ maxTokens: 4096 });
        const turns = [
            { role: 'user', content: 'UNIQUE_PLAYER_MSG_1' },
            { role: 'assistant', content: 'UNIQUE_BOT_REPLY_1' },
            { role: 'user', content: 'UNIQUE_PLAYER_MSG_2' },
        ];

        const { systemPrompt, dynamicContext, messages } = cb.build({
            botName: 'McGavin',
            profile,
            deltaState: 'HP: 20/20',
            nearbyBlocks: 'stone',
            turns,
            isSelfPrompting: false,
        });

        expect(systemPrompt).not.toContain('UNIQUE_PLAYER_MSG_1');
        expect(dynamicContext).not.toContain('UNIQUE_PLAYER_MSG_1');
        expect(dynamicContext).not.toContain('UNIQUE_PLAYER_MSG_2');

        // Dynamic context is spliced right before the final user turn so prior turns stay prefix-stable
        expect(messages.map(m => m.role)).toEqual(['user', 'assistant', 'system', 'user']);
        expect(messages[0].content).toBe('UNIQUE_PLAYER_MSG_1');
        expect(messages[1].content).toBe('UNIQUE_BOT_REPLY_1');
        expect(messages[2].content).toContain('[Current Context]');
        expect(messages[2].content).toContain('HP: 20/20');
        expect(messages[3].content).toBe('UNIQUE_PLAYER_MSG_2');

        // Ensure strictFormat merges trailing context + final user turn cleanly without mutating original turns
        const formatted = strictFormat(messages);
        expect(formatted[0]).toEqual({ role: 'user', content: 'UNIQUE_PLAYER_MSG_1' });
        expect(formatted[1]).toEqual({ role: 'assistant', content: 'UNIQUE_BOT_REPLY_1' });
        expect(formatted[2].role).toBe('user');
        expect(formatted[2].content).toContain('HP: 20/20');
        expect(formatted[2].content).toContain('UNIQUE_PLAYER_MSG_2');
        expect(turns[0].role).toBe('user');
    });

    it('filters older self-prompt noise while always retaining the latest self-prompt trigger', () => {
        const cb = new ContextBuilder({ maxTokens: 4096 });
        const turns = [
            { role: 'system', content: "You are self-prompting with the goal: 'Mine iron'. Respond:" },
            { role: 'assistant', content: 'Just thinking aloud without a command' },
            { role: 'assistant', content: '!collectBlocks("iron_ore", 3)' },
            { role: 'system', content: 'Action output:\nCollected 3 raw_iron.' },
            { role: 'system', content: "You are self-prompting with the goal: 'Mine iron'. Your next response MUST contain a command." },
        ];

        const { turns: selected, dynamicContext } = cb.build({
            botName: 'McGavin',
            profile,
            goal: 'Mine iron',
            examples: 'EXAMPLE_SHOULD_BE_SKIPPED_IN_SP',
            turns,
            isSelfPrompting: true,
        });

        // Older self-prompt reminder and chatter-only assistant turn are stripped
        expect(selected.map(t => t.content)).toEqual([
            '!collectBlocks("iron_ore", 3)',
            'Collected 3 raw_iron.',
            "You are self-prompting with the goal: 'Mine iron'. Your next response MUST contain a command.",
        ]);
        expect(dynamicContext).not.toContain('EXAMPLE_SHOULD_BE_SKIPPED_IN_SP');
    });

    it('truncates older turns when conversation exceeds budget while keeping most recent turns', () => {
        const cb = new ContextBuilder({ maxTokens: 600, responseReserve: 100, minConversation: 120 });
        const turns = Array.from({ length: 12 }, (_, i) => ({
            role: i % 2 === 0 ? 'user' : 'assistant',
            content: `Message #${i}: ` + 'x'.repeat(80),
        }));

        const { turns: selected } = cb.build({
            botName: 'McGavin',
            profile,
            turns,
            isSelfPrompting: false,
        });

        expect(selected.length).toBeGreaterThan(0);
        expect(selected.length).toBeLessThan(turns.length);
        expect(selected[selected.length - 1].content).toContain('Message #11:');
    });
});
