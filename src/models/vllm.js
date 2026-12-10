import { OpenAICompatible } from './openai_compatible.js';

/**
 * vLLM / SGLang preset over the engine-agnostic OpenAICompatible adapter.
 * Gains params forwarding, think-tag stripping, embed(), and length-truncation safety.
 */
export class VLLM extends OpenAICompatible {
    static prefix = 'vllm';

    constructor(model_name, url, params) {
        super(model_name, url, params, {
            label: 'VLLM',
            defaultUrl: 'http://0.0.0.0:8000/v1',
            defaultApiKey: 'not-needed',
            defaultModel: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B',
        });
        // Preserve legacy field name in case any external script touches it
        this.vllm = this.openai;
    }
}