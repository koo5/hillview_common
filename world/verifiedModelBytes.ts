import { digestHex } from './sha256';
import { RequestFailure, responseOrThrow } from './worldRequests';

export async function boundedBody(response: Response, limit: number): Promise<ArrayBuffer> {
	if (!response.body) throw new RequestFailure('Empty model response', false);
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > limit) {
				await reader.cancel();
				throw new RequestFailure('Model response exceeds its size budget', false);
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const result = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		result.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return result.buffer;
}

export async function verifiedModelBytes(url: string, asset: { bytes: number; sha256: string }, signal: AbortSignal) {
	const response = await responseOrThrow(url, signal);
	const bytes = await boundedBody(response, asset.bytes);
	if (bytes.byteLength !== asset.bytes || await digestHex(new Uint8Array(bytes)) !== asset.sha256) {
		throw new RequestFailure('Model checksum or size differs from the manifest', false);
	}
	signal.throwIfAborted();
	return bytes;
}
