import { describe, it, expect, vi } from 'vitest';
import { LMStudio } from '../../src/models/lmstudio.js';

describe('LMStudio.sendRequest (Phase 0: finish_reason=length handling)', () => {
    it('returns truncated output on finish_reason=length without recursive retries', async () => {
        const client = new LMStudio('gemma-4-e4b', 'http://localhost:1234/v1');
        const createSpy = vi.fn().mockResolvedValue({
            choices: [{
                finish_reason: 'length',
                message: { content: '<think>reasoning...</think>!collectBlocks("oak_log", 4)' },
            }],
        });
        client.openai = { chat: { completions: { create: createSpy } } };

        const turns = [
            { role: 'user', content: 'turn 1' },
            { role: 'assistant', content: 'reply 1' },
            { role: 'user', content: 'turn 2' },
        ];

        const out = await client.sendRequest(turns, 'System prompt');
        expect(createSpy).toHaveBeenCalledTimes(1);
        expect(out).toBe('!collectBlocks("oak_log", 4)');
    });

    it('still retries with trimmed turns on actual context_length_exceeded API error', async () => {
        const client = new LMStudio('gemma-4-e4b', 'http://localhost:1234/v1');
        const overflowErr = Object.assign(new Error('Prompt exceeds n_ctx'), {
            code: 'context_length_exceeded',
        });
        const createSpy = vi.fn()
            .mockRejectedValueOnce(overflowErr)
            .mockResolvedValueOnce({
                choices: [{
                    finish_reason: 'stop',
                    message: { content: 'Recovered after trim!' },
                }],
            });
        client.openai = { chat: { completions: { create: createSpy } } };

        const turns = [
            { role: 'user', content: 'old turn' },
            { role: 'assistant', content: 'old reply' },
            { role: 'user', content: 'latest turn' },
        ];

        const out = await client.sendRequest(turns, 'System prompt');
        expect(createSpy).toHaveBeenCalledTimes(2);
        expect(out).toBe('Recovered after trim!');
    });
});
