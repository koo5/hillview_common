import { afterEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import { Frame } from './geodesy';
import { FootprintTiles, buildMapTile, groundedTile, roofTriangles, wallShades, type GroundAt, type OsmKinds } from './footprintTiles';
import { WorldRequests } from './worldRequests';
import { decodeOsmTile, type OsmDecode, type OsmTile } from './mvt';

// one small building with a courtyard near Brandýs' square, and a road past it, as a vector tile reads (mvt.test.ts
// reads tile bytes)
const lat = 50.1871, lon = 14.6617, d = 0.0001, q = d / 4;
const flat: OsmTile = {
	buildings: [{ id: 1, height_m: 9, height_source: 'levels',
		ring: [[lat, lon], [lat, lon + d], [lat - d, lon + d], [lat - d, lon], [lat, lon]],
		holes: [[[lat - q, lon + q], [lat - 3 * q, lon + q], [lat - 3 * q, lon + 3 * q], [lat - q, lon + 3 * q], [lat - q, lon + q]]] }],
	roads: [[[lat + d, lon], [lat + d, lon + 5 * d]]],
	walls: [[[lat - 2 * d, lon], [lat - 2 * d, lon + 3 * d]]],
	water: []
};
const ground: GroundAt = () => ({ h: 230, z: 15 });
const decode: OsmDecode = async (bytes, z, x, y) => decodeOsmTile(bytes, z, x, y);
const ALL: OsmKinds = { buildings: true, roads: true, walls: true, water: true };

type Inner = { wanted: string[]; tiles: Map<string, { key: string; state: string; used: number; flat?: OsmTile;
	group?: THREE.Group; groundZ?: number }>; ground(): void };

/** footprints with `n` vector tiles read and wanted, none standing yet; `at` the ground they stand on, `settled` whether
 * the terrain has */
function waiting(n: number, frame = new Frame(lat, lon, 230), onChange = () => {}, at: GroundAt = ground,
	settled = () => true) {
	const fp = new FootprintTiles(THREE, { format: 'mvt', tileUrl: 'https://earth.example/osm/{z}/{x}/{y}.mvt', frame,
		requests: new WorldRequests(), ground: at, groundSettled: settled, kinds: ALL, onChange, decode });
	const inner = fp as unknown as Inner;
	inner.wanted = Array.from({ length: n }, (_, i) => `15/${17718 + i}/11086`);
	for (const key of inner.wanted) inner.tiles.set(key, { key, state: 'loading', used: 0, flat });
	return { fp, inner };
}

afterEach(() => vi.restoreAllMocks());

describe('FootprintTiles over vector tiles', () => {
	test('vector tiles carry no heights and name no layers: without a ground, the layers or a reader, it refuses to start', () => {
		expect(() => new FootprintTiles(THREE, { format: 'mvt', tileUrl: 'x', frame: new Frame(lat, lon, 0), kinds: ALL })).toThrow('ground');
		expect(() => new FootprintTiles(THREE, { format: 'mvt', tileUrl: 'x', frame: new Frame(lat, lon, 0), ground })).toThrow('kinds');
		expect(() => new FootprintTiles(THREE, { format: 'mvt', tileUrl: 'x', frame: new Frame(lat, lon, 0), ground, kinds: ALL }))
			.toThrow('groundSettled');
		expect(() => new FootprintTiles(THREE, { format: 'mvt', tileUrl: 'x', frame: new Frame(lat, lon, 0), ground, kinds: ALL,
			groundSettled: () => true })).toThrow('decode');
	});

	test('the walls drawn see-through or solid, as chosen, on the tiles standing and those built after', () => {
		const { fp, inner } = waiting(2);
		const walls = () => [...inner.tiles.values()].map((t) =>
			(t.group?.getObjectByName('building walls') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material);
		inner.ground();
		expect(walls().map((m) => m.transparent)).toEqual([true, true]);
		fp.setSolid(true);
		expect(walls().map((m) => [m.transparent, m.depthWrite, m.opacity])).toEqual([[false, true, 1], [false, true, 1]]);
		for (const t of inner.tiles.values()) t.groundZ = undefined;
		inner.ground();
		expect(walls().map((m) => m.transparent)).toEqual([false, false]);
	});

	test('a tile with no ground under it holds settle only while the terrain is still loading (RECON-UI, ea22 note 3)', () => {
		vi.spyOn(performance, 'now').mockReturnValue(0);
		let answers = false, terrainSettled = false;
		const { fp, inner } = waiting(1, undefined, undefined, () => (answers ? { h: 230, z: 15 } : null), () => terrainSettled);
		inner.ground();                                  // no ground yet, and the terrain is still loading: it waits
		expect(fp.stats).toMatchObject({ loading: 1, ungrounded: 0 });
		expect(fp.settled).toBe(false);
		terrainSettled = true;
		expect(fp.settled).toBe(false);                  // not tried since the terrain settled
		inner.ground();                                  // tried again with the terrain settled: nothing to wait for
		expect(fp.stats).toMatchObject({ ready: 0, loading: 0, ungrounded: 1 });
		expect(fp.settled).toBe(true);
		terrainSettled = false;                          // the terrain loads again (the camera moved): it may answer now
		expect(fp.settled).toBe(false);
		terrainSettled = answers = true;
		inner.ground();                                  // and it did: the tile stands
		expect(fp.stats).toMatchObject({ ready: 1, loading: 0, ungrounded: 0 });
		fp.dispose();
	});

	test('a layer toggled: every tile built again from what was read, without it, and not ready until it is', () => {
		vi.spyOn(performance, 'now').mockReturnValue(0);   // the clock stands still: the frame budget is not what is tested
		const { fp, inner } = waiting(2);
		const lines = () => inner.tiles.get(inner.wanted[0])!.group!.children.filter((c) => c instanceof THREE.LineSegments).length;
		inner.ground();
		expect(fp.stats).toMatchObject({ ready: 2, loading: 0 });
		const withRoads = lines();
		fp.setKinds({ ...ALL });                      // the same choice: nothing to do
		expect(fp.stats).toMatchObject({ ready: 2, loading: 0 });
		fp.setKinds({ ...ALL, roads: false });
		expect(fp.stats).toMatchObject({ ready: 0, loading: 2 });
		expect(fp.settled).toBe(false);
		inner.ground();
		expect(fp.stats).toMatchObject({ ready: 2, loading: 0 });
		expect(lines()).toBe(withRoads - 1);
		fp.setKinds({ ...ALL, roads: false, walls: false });
		inner.ground();
		expect(lines()).toBe(withRoads - 2);
		fp.dispose();
	});

	test("a building's courtyard has its own walls, up to the building's roof", () => {
		const g = groundedTile(15, 17718, 11086, flat, ground, { ...ALL, roads: false })!;
		// the mesh holds the walls (two triangles each), then the roof's triangles
		const walls = (t: typeof g.tile) => {
			const mesh = buildMapTile(THREE, new Frame(lat, lon, 230), t).children.find((c) => c instanceof THREE.Mesh) as THREE.Mesh;
			const roof = t.buildings.reduce((n, b) => n + roofTriangles(THREE, b.ring, b.holes ?? []).length, 0);
			return (mesh.geometry.getAttribute('position').count - roof * 3) / 6;
		};
		expect(walls(g.tile)).toBe(8);
		expect(walls({ ...g.tile, buildings: g.tile.buildings.map((b) => ({ ...b, holes: [] })) })).toBe(4);
	});

	test('tiles stand a frame budget at a time, nearest first, and ask for another frame while more wait', () => {
		let clock = 0;
		vi.spyOn(performance, 'now').mockImplementation(() => (clock += 3));   // each look at the clock: 3 ms on
		const onChange = vi.fn();
		const { fp, inner } = waiting(7, undefined, onChange);
		const standing = () => inner.wanted.map((k) => inner.tiles.get(k)!.state === 'ready');
		inner.ground();
		expect(standing()).toEqual([true, true, true, false, false, false, false]);
		expect(onChange).toHaveBeenCalledTimes(1);
		inner.ground();
		inner.ground();
		expect(fp.stats.ready).toBe(7);
		expect(onChange).toHaveBeenCalledTimes(2);    // the last frame had nothing left to ask for
		fp.dispose();
	});

	test('a re-layout carries the standing tiles where tiles built in the new frame stand, nothing rebuilt', () => {
		const a = new Frame(50.0875, 14.4214, 0), b = new Frame(lat, lon, 230);
		const { fp, inner } = waiting(1, a);
		inner.ground();
		const tile = inner.tiles.get(inner.wanted[0])!, built = tile.group!;
		fp.setFrame(b);
		expect(tile.group).toBe(built);
		const want = buildMapTile(THREE, b, groundedTile(15, 17718, 11086, flat, ground, ALL)!.tile);
		built.updateMatrixWorld(true); want.updateMatrixWorld(true);
		const first = (g: THREE.Group) => {
			const line = g.children.find((c) => c instanceof THREE.LineSegments) as THREE.LineSegments;
			const p = line.geometry.getAttribute('position');
			return new THREE.Vector3(p.getX(0), p.getY(0), p.getZ(0)).applyMatrix4(line.matrixWorld);
		};
		expect(first(built).distanceTo(first(want))).toBeLessThan(0.01);
		fp.dispose();
	});
});

describe('the walls are shaded by the way they face', () => {
	// a square, its walls in turn north, east, south and west of the building when wound counter-clockwise from SW
	const sw = [lat - d, lon], se = [lat - d, lon + d], ne = [lat, lon + d], nw = [lat, lon];
	const ccw = [sw, se, ne, nw, sw];   // walls: south, east, north, west
	test('a wall facing the sun (south-south-west) is brighter than one facing north, whichever way the outline runs', () => {
		const [south, east, north, west] = wallShades(ccw, false);
		expect(south).toBeGreaterThan(north);
		expect(west).toBeGreaterThan(east);
		// wound the other way, the same walls get the same light
		const cw = [...ccw].reverse();   // walls: west, north, east, south
		const [w2, n2, e2, s2] = wallShades(cw, false);
		expect([s2, e2, n2, w2].map((v) => v.toFixed(6))).toEqual([south, east, north, west].map((v) => v.toFixed(6)));
		for (const v of [south, east, north, west]) expect(v).toBeGreaterThan(0.5);
	});

	test('a courtyard\'s walls face into it: the light falls the other way', () => {
		const [south, , north] = wallShades(ccw, true);
		expect(north).toBeGreaterThan(south);
	});

	test('the tile\'s walls carry their shades as colours, darker at the foot', () => {
		const g = buildMapTile(THREE, new Frame(lat, lon, 230), { z: 15, x: 17718, y: 11086, buildings: [
			{ id: 9, height_m: 9, height_source: 'levels', ring: ccw.map(([a, b]) => [a, b, 230]) }] } as never);
		const walls = g.getObjectByName('building walls') as THREE.Mesh;
		const c = walls.geometry.getAttribute('color');
		expect(c.count).toBe(walls.geometry.getAttribute('position').count);
		// the first wall's first vertex is at its foot, its third at its top
		expect(c.getX(0)).toBeLessThan(c.getX(2));
	});
});

describe('roofs', () => {
	const sw = [lat - d, lon], se = [lat - d, lon + d], ne = [lat, lon + d], nw = [lat, lon];
	const area = (tris: (readonly number[])[][]) => tris.reduce((s, [a, b, c]) =>
		s + Math.abs((b[1] - a[1]) * (c[0] - a[0]) - (c[1] - a[1]) * (b[0] - a[0])) / 2, 0);
	test('an outline is filled whole, wound either way, its closing point left out', () => {
		const ring = [sw, se, ne, nw, sw];
		expect(roofTriangles(THREE, ring, []).length).toBe(2);
		expect(area(roofTriangles(THREE, ring, []))).toBeCloseTo(d * d, 12);
		expect(area(roofTriangles(THREE, [...ring].reverse(), []))).toBeCloseTo(d * d, 12);
	});

	test('a courtyard is left open', () => {
		const ring = [sw, se, ne, nw, sw];
		const hole = [[lat - 3 * q, lon + q], [lat - q, lon + q], [lat - q, lon + 3 * q], [lat - 3 * q, lon + 3 * q], [lat - 3 * q, lon + q]];
		expect(area(roofTriangles(THREE, ring, [hole]))).toBeCloseTo(d * d - (2 * q) * (2 * q), 12);
	});

	test('the tile\'s roofs stand at the walls\' top, in the walls\' mesh, lit as a roof', () => {
		const frame = new Frame(lat, lon, 230);
		const g = buildMapTile(THREE, frame, { z: 15, x: 17718, y: 11086, buildings: [
			{ id: 9, height_m: 9, height_source: 'levels', ring: [sw, se, ne, nw, sw].map(([a, b]) => [a, b, 230]) }] } as never);
		const walls = g.getObjectByName('building walls') as THREE.Mesh;
		const p = walls.geometry.getAttribute('position');
		// four walls of two triangles, then the roof's two
		expect(p.count).toBe(4 * 6 + 2 * 3);
		g.updateMatrixWorld(true);
		const roofCorner = new THREE.Vector3(p.getX(4 * 6), p.getY(4 * 6), p.getZ(4 * 6)).applyMatrix4(walls.matrixWorld);
		expect(frame.toGeodetic(roofCorner.x, roofCorner.y, roofCorner.z)[2]).toBeCloseTo(239, 3);
	});
});
