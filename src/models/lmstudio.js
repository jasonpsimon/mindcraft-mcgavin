import { OpenAICompatible } from './openai_compatible.js';

/**
 * LM Studio convenience preset over the engine-agnostic OpenAICompatible adapter.
 * Preserves backwards compatibility for profiles using `"model": "lmstudio/..."`.
 */
export class LMStudio extends OpenAICompatible {
    static prefix = 'lmstudio';

    constructor(model_name, url, params) {
        super(model_name, url, params, {
            label: 'LMStudio',
            defaultUrl: 'http://localhost:1234/v1',
            defaultApiKey: 'lm-studio',
            defaultModel: 'andy-4.1',
            defaultEmbedModel: 'text-embedding-nomic-embed-text-v1.5',
        });
    }
}
