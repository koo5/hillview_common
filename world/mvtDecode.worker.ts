import { decodeOsmTile } from './mvt';
import type { MvtReply, MvtRequest } from './mvtWorker';

// Only loaded in the worker: a vector tile's protobuf decoding and clipping never run on the renderer's thread.
const scope = self as unknown as {
	onmessage: ((event: MessageEvent<MvtRequest>) => void) | null;
	postMessage: (reply: MvtReply) => void;
};
scope.onmessage = ({ data: { id, bytes, z, x, y } }) => {
	try {
		scope.postMessage({ id, tile: decodeOsmTile(bytes, z, x, y) });
	} catch (error) {
		scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
	}
};
