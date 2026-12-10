import { describe, it, expect, vi } from 'vitest';
import {
    buildCommandJsonSchema,
    formatCommandCall,
    parseStructuredCommand,
} from '../../src/models/structured_command.js';
import { OpenAICompatible } from '../../src/models/openai_compatible.js';

describe('Engine-Agnostic Constrained Self-Prompting (Phase 5 / #41)', () => {
    it('builds strict JSON schema with command enum and formats structured commands', () => {
        const schema = buildCommandJsonSchema(['!collectBlocks', '!craftRecipe', '!inventory']);
        expect(schema.type).toBe('json_schema');
        expect(schema.json_schema.strict).toBe(true);
        expect(schema.json_schema.schema.properties.cmd.enum).toEqual(['!collectBlocks', '!craftRecipe', '!inventory']);

        expect(formatCommandCall('!collectBlocks', ['oak_log', 4])).toBe('!collectBlocks("oak_log", 4)');
        expect(formatCommandCall('!inventory', [])).toBe('!inventory');
    });

    it('parses clean JSON, recovers truncated JSON, and passes plain !commands through', () => {
        expect(parseStructuredCommand('{"cmd":"!obtainItem","args":["iron_pickaxe",1]}'))
            .toBe('!obtainItem("iron_pickaxe", 1)');

        // Fenced markdown JSON
        expect(parseStructuredCommand('```json\n{"cmd":"!goToSurface","args":[]}\n```'))
            .toBe('!goToSurface');

        // Truncated JSON recovery (missing closing ] and })
        expect(parseStructuredCommand('{"cmd":"!craftRecipe","args":["stick",2'))
            .toBe('!craftRecipe("stick", 2)');

        // Severely truncated mid-string salvage
        expect(parseStructuredCommand('{"cmd":"!inventory","args":["trun'))
            .toBe('!inventory("trun")');

        // Plain command passes through unchanged
        expect(parseStructuredCommand('!collectBlocks("stone", 8)'))
            .toBe('!collectBlocks("stone", 8)');
    });

    it('gracefully disables response_format and retries unconstrained if an engine rejects json_schema', async () => {
        const client = new OpenAICompatible('llama-3.1', 'http://localhost:8080/v1');
        const unsupportedErr = Object.assign(new Error('Unsupported response_format: json_schema'), {
            status: 400,
        });
        const createSpy = vi.fn()
            .mockRejectedValueOnce(unsupportedErr)
            .mockResolvedValueOnce({
                choices: [{ finish_reason: 'stop', message: { content: '!collectBlocks("oak_log", 4)' } }],
            });
        client.openai = { chat: { completions: { create: createSpy } } };

        expect(client.supportsStructuredOutput()).toBe(true);
        const schema = buildCommandJsonSchema(['!collectBlocks']);
        const out = await client.sendRequest(
            [{ role: 'user', content: 'Gather logs' }],
            'System',
            '***',
            { responseFormat: schema, maxTokens: 96 }
        );

        expect(createSpy).toHaveBeenCalledTimes(2);
        expect(createSpy.mock.calls[0][0].response_format).toEqual(schema);
        expect(createSpy.mock.calls[0][0].max_tokens).toBe(96);
        expect(createSpy.mock.calls[1][0].response_format).toBeUndefined();
        expect(client.supportsStructuredOutput()).toBe(false);
        expect(out).toBe('!collectBlocks("oak_log", 4)');
    });
});
