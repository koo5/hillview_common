/**
 * OpenStreetMap's vector tiles read in a worker (ea31): decoding a tile's protobuf and clipping its lines took the
 * renderer's thread for each tile that arrived, so the view stuttered as a town's tiles came in.
 */
import type { OsmTile } from './mvt';

export type MvtRequest = { id: number; bytes: ArrayBuffer; z: number; x: number; y: number };
export type MvtReply = { id: number; tile: OsmTile } | { id: number; error: string };

export class MvtWorker {
	private worker: Worker;
	private next = 1;
	private waiting = new Map<number, { resolve: (tile: OsmTile) => void; reject: (e: Error) => void }>();

	constructor() {
		this.worker = new Worker(new URL('./mvtDecode.worker.ts', import.meta.url), { type: 'module' });
		this.worker.onmessage = ({ data }: MessageEvent<MvtReply>) => {
			const w = this.waiting.get(data.id);
			if (!w) return;
			this.waiting.delete(data.id);
			if ('error' in data) w.reject(new Error(`OSM tile: ${data.error}`));
			else w.resolve(data.tile);
		};
		this.worker.onerror = (e) => this.fail(new Error(`OSM tile reader failed: ${e.message}`));
		this.worker.onmessageerror = () => this.fail(new Error('OSM tile reader returned an unreadable message'));
	}

	/** FootprintTiles' `decode`: the bytes go to the worker (transferred, not copied) */
	readonly decode = (bytes: ArrayBuffer, z: number, x: number, y: number): Promise<OsmTile> => {
		const id = this.next++;
		return new Promise((resolve, reject) => {
			this.waiting.set(id, { resolve, reject });
			this.worker.postMessage({ id, bytes, z, x, y } satisfies MvtRequest, [bytes]);
		});
	};

	private fail(e: Error) {
		for (const w of this.waiting.values()) w.reject(e);
		this.waiting.clear();
	}

	dispose() {
		this.fail(new Error('OSM tile reader closed'));
		this.worker.terminate();
	}
}
