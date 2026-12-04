import * as THREE from 'three';
import { afterEach, expect, test, vi } from 'vitest';
import { AuthoredModels, validateAuthoredGlb, validateAuthoredManifest } from './authoredModels';
import { placeAsset } from './cityModelTiles';
import { Frame } from './geodesy';
import { sha256Hex } from './sha256';
import { WorldRequests } from './worldRequests';

const url = 'https://world.example/r1/manifest.json';
const anchor: [number, number, number] = [50.187053, 14.660791, 230];
const makeGlb = (buffer: object = { byteLength: 36 }) => {
	const json = JSON.stringify({ asset: { version: '2.0' }, buffers: [buffer], scenes: [{ nodes: [0] }], scene: 0,
		nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
		bufferViews: [{ buffer: 0, byteLength: 36 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3,
			type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }] });
	const padded = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4));
	const data = new ArrayBuffer(28 + padded.length + 36);
	const view = new DataView(data);
	[0x46546c67, 2, data.byteLength, padded.length, 0x4e4f534a].forEach((word, i) => view.setUint32(i * 4, word, true));
	new Uint8Array(data, 20, padded.length).set(padded);
	view.setUint32(20 + padded.length, 36, true);
	view.setUint32(24 + padded.length, 0x004e4942, true);
	new Float32Array(data, 28 + padded.length).set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	return data;
};
const glb = makeGlb();
const sha = sha256Hex(new Uint8Array(glb));
const asset = { id: 'fx', title: 'F. X. Procházky', anchor: [...anchor], file: `assets/${sha}.glb`, sha256: sha, bytes: glb.byteLength };
const manifest = () => ({ schema: 1, models: [{ ...asset }], credit: { title: 'Brandýs', attribution: 'Hillview',
	source_url: 'https://world.example/', license: 'CC BY 4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/',
	changes: 'Street model informed by survey and photographs' } });

afterEach(() => vi.unstubAllGlobals());

test('requires a bounded immutable manifest with explicit anchor and credit', () => {
	expect(validateAuthoredManifest(manifest(), url).models).toHaveLength(1);
	for (const mutate of [
		(m: ReturnType<typeof manifest>) => { m.schema = 2; },
		(m: ReturnType<typeof manifest>) => { m.models = []; },
		(m: ReturnType<typeof manifest>) => { m.models.push(m.models[0]); },
		(m: ReturnType<typeof manifest>) => { m.models[0].anchor = [0, 181, 0]; },
		(m: ReturnType<typeof manifest>) => { m.models[0].bytes = 9 * 1024 * 1024; },
		(m: ReturnType<typeof manifest>) => { m.models[0].file = `https://elsewhere.example/${sha}.glb`; },
		(m: ReturnType<typeof manifest>) => { m.models[0].file = 'assets/street.glb'; },
		(m: ReturnType<typeof manifest>) => { m.credit.source_url = 'http://world.example'; },
		(m: ReturnType<typeof manifest>) => { m.credit.license_url = 'javascript:void(0)'; },
		(m: ReturnType<typeof manifest>) => { m.models = Array.from({ length: 4 }, (_, i) => ({ ...asset, id: String(i), bytes: 7 * 1024 * 1024 })); }
	]) {
		const bad = manifest();
		mutate(bad);
		expect(() => validateAuthoredManifest(bad, url)).toThrow();
	}
});

test('admits embedded static glTF and refuses external buffers', () => {
	expect(() => validateAuthoredGlb(glb)).not.toThrow();
	expect(() => validateAuthoredGlb(makeGlb({ byteLength: 36, uri: 'https://elsewhere.example/data.bin' }))).toThrow('self-contained');
	expect(() => validateAuthoredGlb(glb.slice(0, -4))).toThrow('container');
});

test('settles after a bad digest, and carries the loaded model to a new frame without fetching again', async () => {
	const m = manifest();
	const bad = 'b'.repeat(64);
	m.models.push({ ...asset, id: 'bad', title: 'Unverified street', sha256: bad, file: `assets/${bad}.glb` });
	const fetch = vi.fn(async (request: string) => request === url ? Response.json(m) : new Response(glb));
	vi.stubGlobal('fetch', fetch);
	const requests = new WorldRequests();
	const a = new Frame(50.18, 14.66, 0), b = new Frame(50, 14.68, 0);
	const layer = new AuthoredModels({ manifestUrl: url, frame: a, requests, onChange: () => {} });
	try {
		expect(layer.settled).toBe(false);
		await vi.waitFor(() => expect(layer.settled).toBe(true));
		expect(layer.stats).toEqual({ drawn: ['fx'], loading: 0, errors: ['Unverified street: Model checksum or size differs from the manifest'] });
		expect(layer.credit?.text).toBe('Brandýs · Hillview');
		const model = layer.group.children[0];
		expect(model.position.distanceTo(new THREE.Vector3(...a.fromGeodetic(...anchor)))).toBeLessThan(0.001);
		layer.setFrame(b);
		const expected = placeAsset(new THREE.Group(), b, anchor);
		model.updateMatrix();
		expected.updateMatrix();
		const point = new THREE.Vector3(50, 20, -30);
		expect(point.clone().applyMatrix4(model.matrix).distanceTo(point.applyMatrix4(expected.matrix))).toBeLessThan(0.01);
		expect(fetch).toHaveBeenCalledTimes(3);
	} finally {
		layer.dispose();
		requests.dispose();
	}
});
