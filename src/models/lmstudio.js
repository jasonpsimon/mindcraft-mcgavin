import OpenAIApi from 'openai';
import { strictFormat, stripThinkTags } from '../utils/text.js';
import { withLLMMetrics } from '../utils/retry.js';

export class LMStudio {
    static prefix = 'lmstudio';
    constructor(model_name, url, params) {
        this.model_name = model_name;
        this.params = params;
        this.openai = new OpenAIApi({
            baseURL: url || 'http://localhost:1234/v1',
            apiKey: 'lm-studio', // LM Studio ignores this but the client requires a non-empty value
        });
    }

    async sendRequest(turns, systemMessage, stop_seq='***') {
        let messages = [{ role: 'system', content: systemMessage }].concat(strictFormat(turns));
        let model = this.model_name || 'andy-4.1';
        let res = null;

        try {
            console.log('Awaiting LM Studio response from model', model);
            const pack = {
                model,
                messages,
                stop: stop_seq,
                ...(this.params || {})
            };
            const completion = await withLLMMetrics(
                { label: 'LMStudio', model },
                () => this.openai.chat.completions.create(pack),
            );
            const choice = completion.choices?.[0];
            const content = choice?.message?.content ?? '';
            if (choice?.finish_reason === 'length') {
                // finish_reason === 'length' means output hit max_tokens, NOT input
                // context overflow. Throwing 'Context length exceeded' here used to
                // trigger recursive turn-slicing retries that burned multiple full
                // generations whenever the model rambled. Return the truncated text.
                console.warn(`[LMStudio] Output hit max_tokens (finish_reason=length, chars=${content.length}) — returning truncated output without recursive retry.`);
            }
            console.log('Received.');
            res = stripThinkTags(content);
        } catch (err) {
            const errMsg = (err?.message || '').toLowerCase();
            const isContextOverflow =
                err?.code === 'context_length_exceeded' ||
                errMsg.includes('context length') ||
                errMsg.includes('n_ctx') ||
                errMsg.includes('too many tokens');
            if (isContextOverflow && turns.length > 1) {
                console.log('Context length exceeded, trying again with shorter context.');
                return await this.sendRequest(turns.slice(1), systemMessage, stop_seq);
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
                    image_url: { url: `data:image/jpeg;base64,${imageBuffer.toString('base64')}` }
                }
            ]
        });
        return this.sendRequest(imageMessages, systemMessage);
    }

    async embed(text) {
        if (text.length > 8191)
            text = text.slice(0, 8191);
        const embedModel = this.model_name || 'text-embedding-nomic-embed-text-v1.5';
        const embedding = await withLLMMetrics(
            { label: 'LMStudio-Embed', model: embedModel },
            () => this.openai.embeddings.create({
                model: embedModel,
                input: text,
                encoding_format: 'float',
            }),
        );
        return embedding.data[0].embedding;
    }
}
