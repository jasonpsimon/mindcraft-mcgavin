import Replicate from 'replicate';
import { toSinglePrompt } from '../utils/text.js';
import { getKey } from '../utils/keys.js';
import { withLLMMetrics } from '../utils/retry.js';

// llama, mistral, gemini
export class ReplicateAPI {
	static prefix = 'replicate';
	constructor(model_name, url, params) {
		this.model_name = model_name;
		this.url = url;
		this.params = params;

		if (this.url) {
			console.warn('Replicate API does not support custom URLs. Ignoring provided URL.');
		}

		this.replicate = new Replicate({
			auth: getKey('REPLICATE_API_KEY'),
		});
	}

	async sendRequest(turns, systemMessage) {
		const stop_seq = '***';
		const prompt = toSinglePrompt(turns, null, stop_seq);
		const model_name = this.model_name || 'meta/meta-llama-3-70b-instruct';

		// Detect Gemini models on Replicate: they ignore `system_prompt` and do
		// not stream reliably, so fold systemMessage into prompt and use run().
		const isGemini = model_name.includes('gemini');
		const input = isGemini
			? {
				prompt: systemMessage + '\n\n' + prompt,
				...(this.params || {}),
			}
			: {
				prompt,
				system_prompt: systemMessage,
				...(this.params || {}),
			};

		let res = null;
		try {
			console.log('Awaiting Replicate API response...');
			// Preserves BT-3b withLLMMetrics telemetry wrap across both Gemini run()
			// and streaming paths.
			const result = await withLLMMetrics(
				{ label: 'Replicate', model: model_name },
				async () => {
					if (isGemini) {
						const output = await this.replicate.run(model_name, { input });
						if (Array.isArray(output)) return output.join('');
						if (typeof output === 'string') return output;
						return String(output ?? '');
					}
					let acc = '';
					for await (const event of this.replicate.stream(model_name, { input })) {
						acc += event;
						if (acc === '') break;
						if (acc.includes(stop_seq)) {
							acc = acc.slice(0, acc.indexOf(stop_seq));
							break;
						}
					}
					return acc;
				},
			);
			res = result;
			if (res && res.includes(stop_seq)) {
				res = res.slice(0, res.indexOf(stop_seq));
			}
		} catch (err) {
			console.log(err);
			res = 'My brain disconnected, try again.';
		}
		console.log('Received.');
		return res;
	}

	async embed(text) {
		const DEFAULT_EMBEDDING_MODEL = "mark3labs/embeddings-gte-base:d619cff29338b9a37c3d06605042e1ff0594a8c3eff0175fd6967f5643fc4d47";

		if (!text || typeof text !== 'string') {
			throw new Error('Text is required for embedding');
		}

		// Always use a dedicated embedding model rather than a chat model
		const isEmbeddingModel = this.model_name && (
			this.model_name.includes('embed') ||
			this.model_name.includes('gte') ||
			this.model_name.includes('e5-')
		);
		const embedModel = isEmbeddingModel ? this.model_name : DEFAULT_EMBEDDING_MODEL;

		const extractEmbedding = (output) => {
			if (!output) return null;
			if (output.vectors) return output.vectors;
			if (Array.isArray(output)) return output;
			if (output.embedding) return output.embedding;
			if (output.embeddings) {
				return Array.isArray(output.embeddings[0]) ? output.embeddings[0] : output.embeddings;
			}
			return null;
		};

		try {
			const output = await withLLMMetrics(
				{ label: 'Replicate-Embed', model: embedModel },
				() => this.replicate.run(embedModel, { input: { text } }),
			);
			const embedding = extractEmbedding(output);
			if (embedding) return embedding;
			throw new Error('Unknown embedding output format');
		} catch (err) {
			console.error('Replicate embed error:', err.message || err);
			throw err;
		}
	}
}
