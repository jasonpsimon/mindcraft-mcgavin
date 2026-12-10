import { describe, it, expect, vi } from 'vitest';
import Vec3 from 'vec3';
import { ReplicateAPI } from '../../src/models/replicate.js';
import { getFullState } from '../../src/agent/library/full_state.js';
import { createMockBot } from '../helpers/mock-bot.js';

describe('Ported upstream fixes (#42)', () => {
    it('ReplicateAPI uses run() with combined system prompt for Gemini and dedicated embed model for embed()', async () => {
        const prevKey = process.env.REPLICATE_API_KEY;
        process.env.REPLICATE_API_KEY = 'test-replicate-key';
        try {
            const rep = new ReplicateAPI('google/gemini-2.5-flash');
            const runSpy = vi.fn()
                .mockResolvedValueOnce(['Hello ', 'world***ignored'])
                .mockResolvedValueOnce({ vectors: [0.25, 0.5, 0.75] });
            const streamSpy = vi.fn();
            rep.replicate = { run: runSpy, stream: streamSpy };

            const reply = await rep.sendRequest([{ role: 'user', content: 'Hi' }], 'Be friendly');
            expect(reply).toBe('Hello world');
            expect(streamSpy).not.toHaveBeenCalled();
            expect(runSpy.mock.calls[0][1].input.prompt).toContain('Be friendly');
            expect(runSpy.mock.calls[0][1].input.system_prompt).toBeUndefined();

            // embed() must NOT call chat model google/gemini-2.5-flash; falls back to dedicated embedder
            const vec = await rep.embed('mine iron');
            expect(vec).toEqual([0.25, 0.5, 0.75]);
            expect(runSpy.mock.calls[1][0]).toContain('embeddings-gte-base');
        } finally {
            if (prevKey === undefined) delete process.env.REPLICATE_API_KEY;
            else process.env.REPLICATE_API_KEY = prevKey;
        }
    });

    it('getFullState derives rich dashboard action.kind including deterministic survivor execution', () => {
        const bot = createMockBot();
        bot.entity.position = new Vec3(0, 64, 0);
        bot.game = { dimension: 'overworld', gameMode: 'survival' };
        bot.time = { timeOfDay: 6000 };
        bot.inventory.slots = [];
        bot.blockAt = () => ({ name: 'stone' });

        // Deterministic survivor running
        const detAgent = {
            name: 'McGavin',
            bot,
            isIdle: () => true,
            actions: { currentActionLabel: '' },
            mode_profile: {
                _detRunning: true,
                headIndex: 0,
                survivorQueue: [{ predicate: { has: 'iron_pickaxe', min: 1 } }],
            },
            self_prompter: { isStopped: () => true, isPaused: () => false, isActive: () => false },
        };
        const stDet = getFullState(detAgent);
        expect(stDet.action.kind).toBe('acting');
        expect(stDet.action.current).toBe('Obtaining iron_pickaxe');

        // Active self-prompter between actions -> Thinking
        const thinkAgent = {
            name: 'McGavin',
            bot,
            isIdle: () => true,
            actions: { currentActionLabel: '' },
            self_prompter: { isStopped: () => false, isPaused: () => false, isActive: () => true },
        };
        const stThink = getFullState(thinkAgent);
        expect(stThink.action.kind).toBe('thinking');
        expect(stThink.action.current).toBe('Thinking');

        // Stopped self-prompter -> Stopped
        const stoppedAgent = {
            name: 'McGavin',
            bot,
            isIdle: () => true,
            actions: { currentActionLabel: '' },
            self_prompter: { isStopped: () => true, isPaused: () => false, isActive: () => false },
        };
        const stStopped = getFullState(stoppedAgent);
        expect(stStopped.action.kind).toBe('stopped');
        expect(stStopped.action.current).toBe('Stopped');
    });
});
