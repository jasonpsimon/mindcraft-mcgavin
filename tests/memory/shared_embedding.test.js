import { describe, it, expect, vi } from 'vitest';
import { EpisodicMemory } from '../../src/memory/episodic_memory.js';
import { LongTermMemory } from '../../src/memory/long_term_memory.js';

describe('Shared query vector reuse across memory subsystems (Phase 0)', () => {
    it('EpisodicMemory.getFormattedMemories uses precomputedVector without calling embed()', async () => {
        const embedSpy = vi.fn().mockResolvedValue([0.1, 0.2]);
        const mem = new EpisodicMemory('TestBot', { embed: embedSpy });
        mem._indexReady = true;
        mem.episodeCache = [{ id: 'ep-1', text: 'Mined iron', timestamp: Date.now() }];
        mem.index = {
            queryItems: vi.fn().mockResolvedValue([{
                item: { id: 'ep-1', metadata: { text: 'Mined iron', timestamp: Date.now() } },
                score: 0.91,
            }]),
        };

        const precomputed = [0.9, 0.1];
        const out = await mem.getFormattedMemories('mine iron', 3, precomputed);

        expect(embedSpy).not.toHaveBeenCalled();
        expect(mem.index.queryItems).toHaveBeenCalledWith(precomputed, 'mine iron', 3);
        expect(out).toContain('Mined iron');
    });

    it('LongTermMemory.getFormattedKnowledge uses precomputedVector without calling embed()', async () => {
        const embedSpy = vi.fn().mockResolvedValue([0.1, 0.2]);
        const ltm = new LongTermMemory('TestBot', { embed: embedSpy });
        ltm._indexReady = true;
        ltm.facts.set('ltm-1', { text: 'Base at 0,64,0', category: 'place', timestamp: Date.now() });
        ltm.index = {
            queryItems: vi.fn().mockResolvedValue([{
                item: { id: 'ltm-1', metadata: { text: 'Base at 0,64,0', category: 'place', timestamp: Date.now() } },
                score: 0.95,
            }]),
        };

        const precomputed = [0.5, 0.5];
        const out = await ltm.getFormattedKnowledge('where is base', 5, precomputed);

        expect(embedSpy).not.toHaveBeenCalled();
        expect(ltm.index.queryItems).toHaveBeenCalledWith(precomputed, 'where is base', 10);
        expect(out).toContain('Base at 0,64,0');
    });
});
