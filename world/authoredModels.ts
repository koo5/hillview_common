import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeModel, placeAsset } from './cityModelTiles';
import type { Credit } from './earth';
import { rigid, type Frame, type Vec3 } from './geodesy';
import { boundedBody, verifiedModelBytes } from './verifiedModelBytes';
import { RequestFailure, responseOrThrow, type RequestSpec, type WorldRequests } from './worldRequests';

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_MODEL_BYTES = 8 * 1024 * 1024;
const MAX_LAYER_BYTES = 24 * 1024 * 1024;
const MAX_MODELS = 12;

type AuthoredModel = { id: string; title: string; anchor: Vec3; file: string; sha256: string; bytes: number };
type Manifest = { schema: 1; models: AuthoredModel[]; credit: { title: string; attribution: string; source_url: string;
	license: string; license_url: string; changes: string } };

function https(url: unknown) {
	return typeof url === 'string' && URL.canParse(url) && new URL(url).protocol === 'https:';
}

/** Schema 1 uses local metres, glTF x east, y up, z south, about a WGS84 ellipsoidal anchor. */
export function validateAuthoredManifest(value: unknown, manifestUrl: string): Manifest {
	const m = value as Manifest;
	const credit = m?.credit;
	if (m?.schema !== 1 || !Array.isArray(m.models) || !m.models.length || m.models.length > MAX_MODELS || !credit ||
		![credit.title, credit.attribution, credit.license, credit.changes].every(s => typeof s === 'string' && s.length > 0) ||
		!https(credit.source_url) || !https(credit.license_url)) {
		throw new RequestFailure('Unsupported authored-model manifest or credit', false);
	}
	const ids = new Set<string>();
	let totalBytes = 0;
	const origin = new URL(manifestUrl).origin;
	for (const model of m.models) {
		if (!model || typeof model.id !== 'string' || !model.id || ids.has(model.id) || typeof model.title !== 'string' ||
			!model.title || !Array.isArray(model.anchor) || model.anchor.length !== 3 || !model.anchor.every(Number.isFinite) ||
			Math.abs(model.anchor[0]) > 90 || Math.abs(model.anchor[1]) > 180 || Math.abs(model.anchor[2]) > 20_000 ||
			!Number.isInteger(model.bytes) || model.bytes <= 28 || model.bytes > MAX_MODEL_BYTES ||
			typeof model.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(model.sha256) ||
			typeof model.file !== 'string' || !URL.canParse(model.file, manifestUrl)) {
			throw new RequestFailure('Invalid or oversized authored model', false);
		}
		const url = new URL(model.file, manifestUrl);
		if (url.origin !== origin || !url.pathname.endsWith(`/${model.sha256}.glb`) || url.search || url.hash) {
			throw new RequestFailure('Authored models must use content-addressed GLBs on the manifest origin', false);
		}
		ids.add(model.id);
		totalBytes += model.bytes;
		if (totalBytes > MAX_LAYER_BYTES) throw new RequestFailure('Authored models exceed the layer byte budget', false);
	}
	return m;
}

/** The trial publishes static colored meshes with one embedded BIN. Refuse external reads and compressed geometry. */
export function validateAuthoredGlb(bytes: ArrayBuffer) {
	const v = new DataView(bytes);
	const n = bytes.byteLength >= 28 ? v.getUint32(12, true) : 0;
	if (!n || n > 512 * 1024 || n % 4 || n + 28 > bytes.byteLength || v.getUint32(0, true) !== 0x46546c67 ||
		v.getUint32(4, true) !== 2 || v.getUint32(8, true) !== bytes.byteLength || v.getUint32(16, true) !== 0x4e4f534a ||
		v.getUint32(n + 24, true) !== 0x004e4942 || v.getUint32(n + 20, true) !== bytes.byteLength - n - 28) {
		throw new RequestFailure('Invalid authored GLB container', false);
	}
	const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, n)));
	if (doc.asset?.version !== '2.0' || doc.buffers?.length !== 1 || 'uri' in doc.buffers[0] || doc.images?.length ||
		doc.animations?.length || doc.skins?.length || doc.extensionsRequired?.length || !doc.meshes?.length ||
		!Array.isArray(doc.accessors) || doc.accessors.some((a: { sparse?: unknown; count: number }) =>
			a.sparse || !Number.isInteger(a.count) || a.count < 1 || a.count > MAX_MODEL_BYTES / 4)) {
		throw new RequestFailure('Authored GLB must be a self-contained static mesh', false);
	}
}

export class AuthoredModels {
	readonly group = new THREE.Group();
	private discovery: string;
	private downloads: string;
	private disposed = false;
	private providedCredit?: Credit;
	private models = new Map<string, THREE.Group>();

	constructor(private o: { manifestUrl: string; frame: Frame; requests: WorldRequests; onChange: () => void }) {
		this.discovery = o.requests.scope('authored model manifest');
		this.downloads = o.requests.scope('authored models');
		this.group.name = 'Authored models';
		o.requests.reconcile(this.discovery, [this.spec(o.manifestUrl, 'manifest', 'Authored model manifest', async signal => {
			const response = await responseOrThrow(o.manifestUrl, signal);
			const text = new TextDecoder().decode(await boundedBody(response, MAX_MANIFEST_BYTES));
			const manifest = validateAuthoredManifest(JSON.parse(text), o.manifestUrl);
			signal.throwIfAborted();
			const c = manifest.credit;
			this.providedCredit = { text: `${c.title} · ${c.attribution}`, url: c.source_url, licence: c.license,
				terms_url: c.license_url, changes: c.changes };
			o.requests.reconcile(this.downloads, manifest.models.map(model => this.modelSpec(model)));
		})]);
	}

	private spec(url: string, id: string, label: string, run: (signal: AbortSignal) => Promise<void>): RequestSpec {
		return { url, id, label, kind: 'models', observeServer: false, maxAttempts: 2, timeoutMs: 30_000,
			retryWhen: error => error instanceof RequestFailure && error.retryable, run,
			onState: () => { if (!this.disposed) this.o.onChange(); } };
	}
	private modelSpec(model: AuthoredModel) {
		const url = new URL(model.file, this.o.manifestUrl).href;
		return this.spec(url, model.id, model.title, async signal => {
			const bytes = await verifiedModelBytes(url, model, signal);
			validateAuthoredGlb(bytes);
			const gltf = await new GLTFLoader().parseAsync(bytes, '');
			if (signal.aborted || this.disposed) {
				disposeModel(gltf.scene);
				return;
			}
			const group = placeAsset(new THREE.Group(), this.o.frame, model.anchor);
			group.add(gltf.scene);
			this.group.add(group);
			this.models.set(model.id, group);
		});
	}

	get credit() { return this.models.size ? this.providedCredit : undefined; }
	get stats() {
		const jobs = this.o.requests.snapshot().filter(j => j.wanted && (j.scope === this.discovery || j.scope === this.downloads));
		return { drawn: [...this.models.keys()].sort(),
			loading: jobs.filter(j => j.state === 'queued' || j.state === 'loading' || j.state === 'retrying').length,
			errors: jobs.filter(j => j.state === 'failed').map(j => `${j.label}: ${j.error}`) };
	}
	get settled() { return this.stats.loading === 0; }
	setFrame(next: Frame) {
		if (next === this.o.frame) return;
		const transform = new THREE.Matrix4().set(...(rigid(this.o.frame, next) as Parameters<THREE.Matrix4['set']>));
		for (const mesh of this.models.values()) mesh.applyMatrix4(transform);
		this.o.frame = next;
	}
	dispose() {
		this.disposed = true;
		this.o.requests.release(this.discovery);
		this.o.requests.release(this.downloads);
		disposeModel(this.group);
		this.models.clear();
	}
}
