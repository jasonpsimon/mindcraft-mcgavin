import { describe, it, expect, vi } from 'vitest';
import { OpenAICompatible } from '../../src/models/openai_compatible.js';
import { LMStudio } from '../../src/models/lmstudio.js';
import { VLLM } from '../../src/models/vllm.js';
import { selectAPI, createModel } from '../../src/models/_model_map.js';

describe('Engine-agnostic OpenAICompatible routing & adapter', () => {
    it('routes engine-agnostic prefixes and custom-url profiles to openai-compatible', () => {
        expect(selectAPI('openai-compatible/qwen2.5-7b').api).toBe('openai-compatible');
        expect(selectAPI('openai-compatible/qwen2.5-7b').model).toBe('qwen2.5-7b');

        expect(createModel(selectAPI('llamacpp/llama-3.1-8b'))).toBeInstanceOf(OpenAICompatible);
        expect(createModel(selectAPI('llama-server/gemma-3-12b'))).toBeInstanceOf(OpenAICompatible);
        expect(createModel(selectAPI('mlx/mlx-community/Qwen2.5-7B-4bit'))).toBeInstanceOf(OpenAICompatible);
        expect(createModel(selectAPI('local-openai/mistral-7b'))).toBeInstanceOf(OpenAICompatible);

        // Custom URL with an unprefixed model name falls back to openai-compatible
        const custom = selectAPI({ model: 'qwen3-8b', url: 'http://127.0.0.1:8080/v1' });
        expect(custom.api).toBe('openai-compatible');
        expect(custom.url).toBe('http://127.0.0.1:8080/v1');

        // Existing prefixes remain intact and non-conflicting
        expect(selectAPI('openai/gpt-4o').api).toBe('openai');
        expect(selectAPI('local/llama3').api).toBe('ollama');
        expect(selectAPI('lmstudio/gemma-4-e4b').api).toBe('lmstudio');
        expect(selectAPI('vllm/meta-llama-3').api).toBe('vllm');
    });

    it('creates OpenAICompatible instances with LMStudio and VLLM as subclasses', () => {
        const generic = createModel(selectAPI({
            model: 'llamacpp/qwen2.5-7b',
            url: 'http://localhost:8080/v1',
        }));
        expect(generic).toBeInstanceOf(OpenAICompatible);
        expect(generic.url).toBe('http://localhost:8080/v1');

        const lms = new LMStudio('gemma-4-e4b');
        expect(lms).toBeInstanceOf(OpenAICompatible);
        expect(lms.url).toBe('http://localhost:1234/v1');

        const vllm = new VLLM('meta-llama-3');
        expect(vllm).toBeInstanceOf(OpenAICompatible);
        expect(vllm.url).toBe('http://0.0.0.0:8000/v1');
    });

    it('strips api_key from request payload, strips <think> tags, and does not mutate caller turns', async () => {
        const client = new OpenAICompatible('qwen3-8b', 'http://localhost:8080/v1', {
            api_key: 'secret-token',
            temperature: 0.4,
        });
        const createSpy = vi.fn().mockResolvedValue({
            choices: [{
                finish_reason: 'stop',
                message: { content: '<think>internal chain</think>Hello player!' },
            }],
        });
        client.openai = { chat: { completions: { create: createSpy } } };

        const turns = [{ role: 'user', content: 'Hi' }];
        const out = await client.sendRequest(turns, 'You are a helpful bot.');

        expect(out).toBe('Hello player!');
        expect(turns).toEqual([{ role: 'user', content: 'Hi' }]);

        const sentPack = createSpy.mock.calls[0][0];
        expect(sentPack.api_key).toBeUndefined();
        expect(sentPack.temperature).toBe(0.4);
        expect(sentPack.model).toBe('qwen3-8b');
    });

    it('returns truncated output on finish_reason=length without recursive retry', async () => {
        const client = new OpenAICompatible('llama-3.1', 'http://localhost:8080/v1');
        const createSpy = vi.fn().mockResolvedValue({
            choices: [{
                finish_reason: 'length',
                message: { content: '!obtainItem("iron_pickaxe", 1)' },
            }],
        });
        client.openai = { chat: { completions: { create: createSpy } } };

        const out = await client.sendRequest(
            [
                { role: 'user', content: 't1' },
                { role: 'assistant', content: 'a1' },
                { role: 'user', content: 't2' },
            ],
            'System'
        );
        expect(createSpy).toHaveBeenCalledTimes(1);
        expect(out).toBe('!obtainItem("iron_pickaxe", 1)');
    });

    it('retries once with trimmed turns on context_length_exceeded and supports embed()', async () => {
        const client = new OpenAICompatible('qwen2.5-7b', 'http://localhost:8080/v1');
        const overflowErr = Object.assign(new Error('Prompt exceeds n_ctx'), {
            code: 'context_length_exceeded',
        });
        const createSpy = vi.fn()
            .mockRejectedValueOnce(overflowErr)
            .mockResolvedValueOnce({
                choices: [{ finish_reason: 'stop', message: { content: 'Recovered!' } }],
            });
        const embedSpy = vi.fn().mockResolvedValue({
            data: [{ embedding: [0.1, 0.2, 0.3] }],
        });
        client.openai = {
            chat: { completions: { create: createSpy } },
            embeddings: { create: embedSpy },
        };

        const out = await client.sendRequest(
            [
                { role: 'user', content: 'old' },
                { role: 'assistant', content: 'old reply' },
                { role: 'user', content: 'new' },
            ],
            'System'
        );
        expect(createSpy).toHaveBeenCalledTimes(2);
        expect(out).toBe('Recovered!');

        const vec = await client.embed('mine iron ore');
        expect(vec).toEqual([0.1, 0.2, 0.3]);
        expect(embedSpy).toHaveBeenCalledTimes(1);
    });
});
