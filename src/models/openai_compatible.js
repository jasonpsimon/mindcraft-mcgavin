/**
 * Engine-agnostic OpenAI-compatible LLM & Embeddings adapter.
 *
 * Works with ANY local or self-hosted server exposing OpenAI-compatible
 * `/v1/chat/completions` and `/v1/embeddings` endpoints:
 *   - llama.cpp (`llama-server`)
 *   - MLX (`mlx_lm.server`)
 *   - Ollama (`/v1`)
 *   - vLLM / SGLang
 *   - LM Studio
 *   - Jan / KoboldCpp / TabbyAPI / LocalAI
 *
 * Profile usage:
 *   { "model": "openai-compatible/gemma-4-e4b", "url": "http://localhost:8080/v1" }
 *   (or aliases: `llamacpp/...`, `mlx/...`, `lmstudio/...`, `vllm/...`)
 *
 * LMStudio and VLLM subclass this adapter so all OpenAI-compatible engines share
 * one tested implementation of metrics, think-tag stripping, and length-handling.
 */

import OpenAIApi from 'openai';
import { strictFormat, stripThinkTags } from '../utils/text.js';
import { withLLMMetrics } from '../utils/retry.js';
import { isStructuredOutputUnsupportedError } from './structured_command.js';

export class OpenAICompatible {
    static prefix = 'openai-compatible';

    constructor(model_name, url, params, options = {}) {
        this.model_name = model_name;
        this.params = params || {};
        this.label = options.label || 'OpenAICompatible';
        this.defaultModel = options.defaultModel || 'local-model';
        this.defaultEmbedModel = options.defaultEmbedModel || 'text-embedding-nomic-embed-text-v1.5';

        const baseURL = url || options.defaultUrl || process.env.OPENAI_COMPATIBLE_BASE_URL || 'http://localhost:8080/v1';
        const apiKey = this.params.api_key || options.defaultApiKey || process.env.OPENAI_COMPATIBLE_API_KEY || 'not-needed';
        this.url = baseURL;

        // Strip adapter-only keys before forwarding params to the completions payload
        const { api_key: _ignoredKey, ...forwardParams } = this.params;
        this.forwardParams = forwardParams;

        this.openai = new OpenAIApi({ baseURL, apiKey });
        // Cached capability flag: flipped to true once if the configured engine
        // rejects `response_format: { type: 'json_schema' }` so future turns skip it cleanly.
        this._structuredOutputUnsupported = false;
    }

    supportsStructuredOutput() {
        return !this._structuredOutputUnsupported;
    }

    async sendRequest(turns, systemMessage, stop_seq = '***', requestOptions = {}) {
        // Shallow-copy turns before strictFormat so recursive retries never double-mutate roles/prefixes
        const safeTurns = (turns || []).map(t => ({ ...t }));
        const messages = [{ role: 'system', content: systemMessage }].concat(strictFormat(safeTurns));
        const model = this.model_name || this.defaultModel;
        let res = null;

        const useStructured = Boolean(requestOptions?.responseFormat && !this._structuredOutputUnsupported);

        try {
            console.log(`Awaiting ${this.label} response from model`, model);
            const pack = {
                model,
                messages,
                stop: stop_seq,
                ...this.forwardParams,
            };
            if (useStructured) {
                pack.response_format = requestOptions.responseFormat;
                if (typeof requestOptions.maxTokens === 'number' && requestOptions.maxTokens > 0) {
                    pack.max_tokens = requestOptions.maxTokens;
                }
            }
            const completion = await withLLMMetrics(
                { label: this.label, model },
                () => this.openai.chat.completions.create(pack),
            );
            const choice = completion.choices?.[0];
            const content = choice?.message?.content ?? '';
            if (choice?.finish_reason === 'length') {
                // Output hit max_tokens, NOT input context overflow. Return the
                // truncated text rather than triggering cascading recursive retries.
                console.warn(`[${this.label}] Output hit max_tokens (finish_reason=length, chars=${content.length}) — returning truncated output without recursive retry.`);
            }
            console.log('Received.');
            res = stripThinkTags(content);
        } catch (err) {
            if (useStructured && isStructuredOutputUnsupportedError(err)) {
                console.warn(`[${this.label}] Engine does not support json_schema response_format — falling back to unconstrained output for future turns.`);
                this._structuredOutputUnsupported = true;
                return await this.sendRequest(turns, systemMessage, stop_seq, { ...requestOptions, responseFormat: null });
            }
            const errMsg = (err?.message || '').toLowerCase();
            const isContextOverflow =
                err?.code === 'context_length_exceeded' ||
                errMsg.includes('context length') ||
                errMsg.includes('n_ctx') ||
                errMsg.includes('too many tokens');
            if (isContextOverflow && turns && turns.length > 1) {
                console.log('Context length exceeded, trying again with shorter context.');
                return await this.sendRequest(turns.slice(1), systemMessage, stop_seq, requestOptions);
            } else {
                console.log(err);
                res = 'My brain disconnected, try again.';
            }
        }
        return res;
    }

    async sendVisionRequest(messages, systemMessage, imageBuffer) {
        const imageMessages = [...messages];
        imageMessages.push({
            role: 'user',
            content: [
                { type: 'text', text: systemMessage },
                {
                    type: 'image_url',
                    image_url: { url: `data:image/jpeg;base64,${imageBuffer.toString('base64')}` },
                },
            ],
        });
        return this.sendRequest(imageMessages, systemMessage);
    }

    async embed(text) {
        if (text.length > 8191) {
            text = text.slice(0, 8191);
        }
        const embedModel = this.model_name || this.defaultEmbedModel;
        const embedding = await withLLMMetrics(
            { label: `${this.label}-Embed`, model: embedModel },
            () => this.openai.embeddings.create({
                model: embedModel,
                input: text,
                encoding_format: 'float',
            }),
        );
        return embedding.data[0].embedding;
    }
}
