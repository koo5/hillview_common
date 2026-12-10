/**
 * OpenStreetMap round the camera, tile by tile (2026-10-01): what terrainTiles.ts does for the
 * ground, for buildings, roads and water. The map used to be one 800 m circle per solve; this is
 * the map wherever the camera goes.
 *
 * Tiles are /map/tile/15/{x}/{y}.json (api routers/terrain.py): every vertex as lat, lon and an
 * ELLIPSOIDAL height (bare earth + N), placed here by geodesy.ts into the scene's frame -- the
 * same exact step as the terrain and the solves -- and stored relative to the tile's centre.
 *
 * Drawn as the per-solve map draws them, so the two read alike: buildings as wireframes coloured
 * by where their height came from (a default is a guess and must not look surveyed), translucent
 * walls, a flat roof at the footprint's mean ground plus its height; roads, walls and water as
 * lines lifted a little off the ground.
 *
 * Overpass is a shared service: a refused tile (503) is retried by the desired-data scheduler, not drawn empty.
 *
 * The same drawing reads earth's OpenStreetMap vector tiles too (format 'mvt': a channel's `osm` release). Those carry
 * no heights, so everything stands on the terrain the scene draws (`ground`: its height and tile zoom at a point):
 * buildings at their vertices, roads, walls and water every DRAPE_STEP_M along. A tile waits until the terrain answers
 * under all of it, and is built again when finer terrain arrives at its centre. Buildings, roads, walls and water are
 * each the viewer's own toggle (OsmKinds), drawn wherever they are, city models or not (the operator, 2026-11-21).
 */
import type * as THREE_NS from 'three';
import { Frame, rigid, type Vec3 } from './geodesy';
import type { FlatLine, OsmDecode, OsmTile } from './mvt';
import { WorldRequests, responseOrThrow, requestHeaders } from './worldRequests';
import { REF_VIEW, inFrustum, pxPerRad, tileLonLat, tileOf, type View } from './terrainTiles';

type Three = typeof THREE_NS;
type V = [number, number, number];
type Line = { id?: number; line: V[] };
export type MapTile = {
	z: number; x: number; y: number;
	/** `holes`: its courtyards (vector tiles; the workbench's /map/tile gives outlines only) */
	buildings: { id?: number; ring: V[]; holes?: V[][]; height_m: number; height_source?: string }[];
	roads: Line[]; walls: Line[]; water: (Line & { area?: boolean })[];
	/** one per named way per tile, at the midpoint of its longest segment (api: _tile_labels) */
	labels?: { name: string; kind: string; at: [number, number, number | null]; len_m: number }[];
};

/** a map tile's name, placed in the world frame, a little above the ground it names */
export type TileLabel = { id: string; name: string; kind: string; p: Vec3; len: number };
const LABEL_LIFT_M = 3;

const Z = 15;
const COLOURS = { height: 0xff9a2e, levels: 0xd08a44, default: 0x7a6a55 } as const;

/** the building a map tile is worth loading for: this tall, at least MIN_PX on screen */
const BUILDING_M = 10;
const MIN_PX = 3;
/** however far a telephoto reaches, map tiles stop here (zoom 15 tiles are ~800 m) */
const REACH_MAX_M = 30_000;

/**
 * The map tiles to draw (2026-10-02): every tile within `radiusM` of the camera, and, IN VIEW,
 * every tile out to where a BUILDING_M building still covers MIN_PX at the view's magnification --
 * ~3 km at an ordinary field of view, the 30 km cap through a telephoto. Distances are from the
 * camera itself, height included, so from high above nothing street-level is asked for. In view
 * comes first, nearest first; then the rest, up to `max`.
 */
export function selectMapTiles(frame: Frame, cam: Vec3, radiusM: number, max: number, view?: View,
	/** the ground's ellipsoidal height at a point, if known (the terrain tiles') */
	groundAt?: (lat: number, lon: number) => number | null): [number, number][] {
	const k = pxPerRad(view ?? REF_VIEW);
	const reach = view ? Math.min(REACH_MAX_M, Math.max(radiusM, (BUILDING_M * k) / MIN_PX)) : radiusM;
	const [lat, lon] = frame.toGeodetic(...cam);
	const dLat = reach / 111_000, dLon = reach / (111_000 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
	const [x0, y0] = tileOf(lat + dLat, lon - dLon, Z);
	const [x1, y1] = tileOf(lat - dLat, lon + dLon, Z);
	const out: { x: number; y: number; d: number; inView: boolean }[] = [];
	for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
		const b = tileLonLat(Z, x, y);
		const ground = groundAt?.((b.n + b.s) / 2, (b.w + b.e) / 2) ?? null;
		const c = frame.fromGeodetic((b.n + b.s) / 2, (b.w + b.e) / 2, ground ?? frame.h);
		const to = [c[0] - cam[0], c[1] - cam[1], c[2] - cam[2]];
		const d = Math.hypot(to[0], to[1], to[2]);
		// in view: the tile as a box from its centre's ground down/up by what a town can span
		const inView = !!view && d > 1 && d <= reach + 600 && inFrustum([b.n, b.s].flatMap((la) => [b.w, b.e].flatMap((lo) =>
			[frame.fromGeodetic(la, lo, (ground ?? frame.h) - 50), frame.fromGeodetic(la, lo, (ground ?? frame.h) + 150)])), cam, view);
		if (d <= radiusM + 600 || (inView && d <= reach + 600)) out.push({ x, y, d, inView });
	}
	return out.sort((a, b) => Number(b.inView) - Number(a.inView) || a.d - b.d).slice(0, max).map((t) => [t.x, t.y]);
}

const WALLS = 'building walls';

/** The buildings' walls see-through (the ground and points behind them show; blended, unsorted, so each wall behind
 * another is drawn too) or solid (no blending, the nearest wall hides the rest: cheaper to draw). */
export function lookOfWalls(m: THREE_NS.MeshBasicMaterial, solid: boolean) {
	m.transparent = !solid;
	m.opacity = solid ? 1 : 0.22;
	m.depthWrite = solid;
	m.color.setHex(solid ? 0xb09a7c : 0x6b4a1f);
	m.needsUpdate = true;
}

/** a tile's walls in the look chosen */
function lookOfTile(group: THREE_NS.Group | undefined, solid: boolean) {
	const walls = group?.getObjectByName(WALLS) as THREE_NS.Mesh<THREE_NS.BufferGeometry, THREE_NS.MeshBasicMaterial> | undefined;
	if (walls) lookOfWalls(walls.material, solid);
}

/** where the walls' light comes from: degrees clockwise from north, the sun of a summer afternoon (SSW) */
const SUN_AZIMUTH_DEG = 210;
/** a wall turned from the sun keeps this much of its colour; one facing it all (the operator 12-10: "a little") */
const WALL_SHADOW = 0.62;
/** a wall's foot against its top, as the ground shades it */
const WALL_FOOT = 0.85;

/**
 * Each wall of a ring, lit by the direction its outer face looks: 1 facing SUN_AZIMUTH_DEG, WALL_SHADOW turned away,
 * between by the cosine. A wall's outer face is read from the ring's winding (lat/lon, its own east-north plane): the
 * outline's walls face out of the building, a courtyard's (`hole`) into the courtyard.
 */
export function wallShades(ring: readonly (readonly number[])[], hole: boolean): number[] {
	const k = Math.cos((ring[0][0] * Math.PI) / 180);
	const en = ring.map((v) => [v[1] * k, v[0]]);
	let area = 0;
	for (let i = 0; i + 1 < en.length; i++) area += en[i][0] * en[i + 1][1] - en[i + 1][0] * en[i][1];
	// counter-clockwise: outward is right of travel; a courtyard's walls face the other way
	const out = (area > 0) !== hole ? 1 : -1;
	const a = (SUN_AZIMUTH_DEG * Math.PI) / 180, sun = [Math.sin(a), Math.cos(a)];
	const lit: number[] = [];
	for (let i = 0; i + 1 < en.length; i++) {
		const dx = en[i + 1][0] - en[i][0], dy = en[i + 1][1] - en[i][1], len = Math.hypot(dx, dy) || 1;
		const facing = (out * (dy * sun[0] - dx * sun[1])) / len;
		lit.push(WALL_SHADOW + (1 - WALL_SHADOW) * (facing + 1) / 2);
	}
	return lit;
}

/** a flat roof's light: lit from above, a shade under a wall facing the sun */
const ROOF_LIGHT = 0.9;

/**
 * A building's roof as triangles of its outline's own points, courtyards left open (the operator 12-10: "yes add
 * roofs"): the outline and its holes cut in their east-north plane (THREE.ShapeUtils, earcut), so a ring wound either
 * way, or not quite flat, comes out whole. Each point is the ring's own [lat, lon, ...]; a ring's closing repeat is
 * left out.
 */
export function roofTriangles(THREE: Three, ring: readonly (readonly number[])[],
	holes: readonly (readonly (readonly number[])[])[]): (readonly number[])[][] {
	const open = (r: readonly (readonly number[])[]) => (r.length > 1 && r[0][0] === r.at(-1)![0] && r[0][1] === r.at(-1)![1]
		? r.slice(0, -1) : r.slice());
	const outer = open(ring), inner = holes.map(open).filter((h) => h.length >= 3);
	if (outer.length < 3) return [];
	const k = Math.cos((outer[0][0] * Math.PI) / 180);
	const flat = (r: readonly (readonly number[])[]) => r.map((v) => new THREE.Vector2(v[1] * k, v[0]));
	const points = [...outer, ...inner.flat()];
	return THREE.ShapeUtils.triangulateShape(flat(outer), inner.map(flat)).map((t) => t.map((i) => points[i]));
}

/** One tile's map as a group of merged line sets and one wall mesh (see-through until lookOfWalls says solid). */
export function buildMapTile(THREE: Three, frame: Frame, t: MapTile, replaced = new Set<string>()): THREE_NS.Group {
	const b = tileLonLat(t.z, t.x, t.y);
	const centre = frame.fromGeodetic((b.n + b.s) / 2, (b.w + b.e) / 2, frame.h);
	const at = (lat: number, lon: number, h: number): V => {
		const w = frame.fromGeodetic(lat, lon, h);
		return [w[0] - centre[0], w[1] - centre[1], w[2] - centre[2]];
	};
	const grp = new THREE.Group();
	grp.position.set(centre[0], centre[1], centre[2]);
	const edges: Record<string, number[]> = { height: [], levels: [], default: [] };
	const faces: number[] = [], shade: number[] = [];
	for (const bd of t.buildings ?? []) {
		if (replaced.has(`way/${bd.id}`)) continue;
		const ring = bd.ring;
		if (ring.length < 3) continue;
		const mean = ring.reduce((s, v) => s + v[2], 0) / ring.length;
		const top = mean + bd.height_m;
		const bucket = edges[bd.height_source ?? 'default'] ?? edges.default;
		// walls round the outline and round each courtyard, from the ground under each vertex up to the one roof
		[ring, ...(bd.holes ?? [])].forEach((r, ri) => {
			const base = r.map((v) => at(v[0], v[1], v[2]));
			const roof = r.map((v) => at(v[0], v[1], top));
			const lit = wallShades(r, ri > 0);
			for (let i = 0; i + 1 < r.length; i++) {
				const g0 = base[i], g1 = base[i + 1], r0 = roof[i], r1 = roof[i + 1];
				bucket.push(...g0, ...g1, ...r0, ...r1, ...g0, ...r0);
				faces.push(...g0, ...g1, ...r1, ...g0, ...r1, ...r0);
				// the wall's light at the roof, a little darker at its foot
				const up = lit[i], foot = lit[i] * WALL_FOOT;
				shade.push(foot, foot, foot, foot, foot, foot, up, up, up, foot, foot, foot, up, up, up, up, up, up);
			}
		});
		// the roof: the outline filled at its height, courtyards left open, lit from above
		for (const [a, b2, c] of roofTriangles(THREE, ring, bd.holes ?? [])) {
			faces.push(...at(a[0], a[1], top), ...at(b2[0], b2[1], top), ...at(c[0], c[1], top));
			for (let k = 0; k < 9; k++) shade.push(ROOF_LIGHT);
		}
	}
	for (const [k, arr] of Object.entries(edges)) {
		if (!arr.length) continue;
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
		grp.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: COLOURS[k as keyof typeof COLOURS] })));
	}
	if (faces.length) {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(faces), 3));
		g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(shade), 3));
		// shaded by the colours baked in (wallShades): no light in the scene, nothing more to draw a frame
		const walls = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true }));
		walls.name = WALLS;
		lookOfWalls(walls.material, false);
		grp.add(walls);
	}
	const lines = (items: Line[] | undefined, colour: number, lift: number) => {
		const arr: number[] = [];
		for (const it of items ?? []) {
			for (let i = 0; i + 1 < it.line.length; i++) {
				const a = it.line[i], c = it.line[i + 1];
				arr.push(...at(a[0], a[1], a[2] + lift), ...at(c[0], c[1], c[2] + lift));
			}
		}
		if (!arr.length) return;
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
		grp.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: colour })));
	};
	lines(t.water, 0x2f8fd8, 0.15);
	lines(t.walls, 0x4fa8d8, 1.0);
	lines(t.roads, 0x46d6a0, 0.25);
	grp.userData.tile = `${t.z}/${t.x}/${t.y}`;
	return grp;
}

/** format 'mvt': the main thread's time per frame for standing tiles on the ground. A dense town tile (~700 buildings,
 * ~5,000 vertices) takes ~6 ms to build on a desktop and several times that on a phone; at least one per frame */
const GROUND_BUDGET_MS = 8;

/** which of a vector tile's layers are drawn: each the viewer's own toggle */
export type OsmKinds = { buildings: boolean; roads: boolean; walls: boolean; water: boolean };

/** a road, wall or shore laid on the terrain gets a vertex at least this often, so it follows the ground between OSM's own */
const DRAPE_STEP_M = 8;

/** the ground at a point as the terrain says it: ellipsoidal height, and the zoom of the tile that answered */
export type GroundAt = (lat: number, lon: number) => { h: number; z: number } | null;

const metres = (lat0: number, lon0: number, lat1: number, lon1: number) => {
	const k = 111_320, c = Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180);
	return Math.hypot((lat1 - lat0) * k, (lon1 - lon0) * k * c);
};

/**
 * One vector tile stood on the ground (format 'mvt'), the layers `kinds` names: each building vertex at the terrain's
 * height under it; each road, wall and shore at the terrain every DRAPE_STEP_M at most. Null while the terrain cannot answer
 * under the tile's centre or any of that: the tile waits for it. `groundZ` is the terrain zoom that answered at the
 * centre, so a finer one arriving later can build it again.
 */
export function groundedTile(z: number, x: number, y: number, osm: OsmTile, ground: GroundAt,
	kinds: OsmKinds): { tile: MapTile; groundZ: number } | null {
	const b = tileLonLat(z, x, y);
	const centre = ground((b.n + b.s) / 2, (b.w + b.e) / 2);
	if (!centre) return null;
	const stood = (ring: [number, number][]): V[] | null => {
		const out: V[] = [];
		for (const [lat, lon] of ring) {
			const g = ground(lat, lon);
			if (!g) return null;
			out.push([lat, lon, g.h]);
		}
		return out;
	};
	const buildings: MapTile['buildings'] = [];
	if (kinds.buildings) for (const f of osm.buildings) {
		const ring = stood(f.ring);
		if (!ring) return null;
		const holes: V[][] = [];
		for (const h of f.holes) {
			const hole = stood(h);
			if (!hole) return null;
			holes.push(hole);
		}
		buildings.push({ id: f.id, ring, holes, height_m: f.height_m, height_source: f.height_source });
	}
	const draped = (lines: FlatLine[]): Line[] | null => {
		const out: Line[] = [];
		for (const l of lines) {
			const dense: [number, number][] = [l[0]];
			for (let i = 1; i < l.length; i++) {
				const [la0, lo0] = l[i - 1], [la1, lo1] = l[i];
				const n = Math.ceil(metres(la0, lo0, la1, lo1) / DRAPE_STEP_M);
				for (let k = 1; k < n; k++) dense.push([la0 + ((la1 - la0) * k) / n, lo0 + ((lo1 - lo0) * k) / n]);
				dense.push(l[i]);
			}
			const line = stood(dense);
			if (!line) return null;
			out.push({ line });
		}
		return out;
	};
	const roads = kinds.roads ? draped(osm.roads) : [];
	if (!roads) return null;
	const walls = kinds.walls ? draped(osm.walls) : [];
	if (!walls) return null;
	const water = kinds.water ? draped(osm.water) : [];
	if (!water) return null;
	return { tile: { z, x, y, buildings, roads, walls, water }, groundZ: centre.z };
}

type Entry = { key: string; state: 'loading' | 'ready' | 'failed'; group?: THREE_NS.Group; data?: MapTile; labels?: TileLabel[];
	used: number;
	/** format 'mvt': the tile as read, and the terrain zoom its built group stood on (undefined: to be built) */
	flat?: OsmTile; groundZ?: number;
	/** format 'mvt': its last try to stand found no ground, and the terrain had settled then */
	noGround?: boolean };

export class FootprintTiles {
	readonly group: THREE_NS.Group;
	private tiles = new Map<string, Entry>();
	private wanted: string[] = [];
	private requests: WorldRequests;
	private requestScope: string;
	private ownsRequests: boolean;
	private tick = 0;
	private disposed = false;
	private replaced = new Set<string>();
	setReplaced(next: Set<string>) {
		if (next.size === this.replaced.size && [...next].every(k => this.replaced.has(k))) return;
		const changed = new Set([...next].filter(k => !this.replaced.has(k)));
		for (const key of this.replaced) if (!next.has(key)) changed.add(key);
		this.replaced = next;
		let rebuilt = false;
		for (const tile of this.tiles.values()) if (tile.data?.buildings.some(b => changed.has(`way/${b.id}`))) {
			tile.group?.removeFromParent(); disposeGroup(tile.group);
			tile.group = buildMapTile(this.THREE, this.o.frame, tile.data, this.replaced);
			lookOfTile(tile.group, this.solid);
			rebuilt = true;
		}
		if (rebuilt) { this.version++; this.compose(); this.o.onChange?.(); }
	}
	/** format 'mvt': which layers are drawn. A change builds every tile again from what was read, by the next updates,
	 * nearest first: nothing is fetched again */
	private kinds: OsmKinds | null;
	setKinds(next: OsmKinds) {
		const k = this.kinds;
		if (k && k.buildings === next.buildings && k.roads === next.roads && k.walls === next.walls && k.water === next.water) return;
		this.kinds = { ...next };
		for (const t of this.tiles.values()) if (t.flat) t.groundZ = undefined;
	}
	/** the buildings' walls solid (lookOfWalls): every tile drawn takes the change at once */
	private solid = false;
	setSolid(solid: boolean) {
		if (solid === this.solid) return;
		this.solid = solid;
		for (const t of this.tiles.values()) lookOfTile(t.group, solid);
	}
	/** bumped whenever a tile becomes ready */
	version = 0;

	constructor(
		private THREE: Three,
		private o: {
			/** 'json': the workbench's /map/tile (heights included); 'mvt': earth's OSM vector tiles, stood on `ground` */
			format: 'json' | 'mvt';
			tileUrl: string; frame: Frame; radiusM?: number; maxTiles?: number; requests?: WorldRequests;
			groundAt?: (lat: number, lon: number) => number | null;
			/** format 'mvt': the terrain's height and zoom at a point */
			ground?: GroundAt;
			/** format 'mvt': the terrain has settled, so a point it does not answer now will not be answered by waiting */
			groundSettled?: () => boolean;
			/** format 'mvt': the layers drawn at first (setKinds) */
			kinds?: OsmKinds;
			/** format 'mvt': how a tile's bytes are read (the scene: MvtWorker, off the renderer's thread) */
			decode?: OsmDecode;
			onChange?: () => void }
	) {
		if (o.format === 'mvt' && !o.ground) throw new Error('footprints: vector tiles carry no heights, so they need `ground`');
		if (o.format === 'mvt' && !o.kinds) throw new Error('footprints: vector tiles need the layers to draw (`kinds`)');
		if (o.format === 'mvt' && !o.groundSettled)
			throw new Error('footprints: vector tiles need to know when the terrain has settled (`groundSettled`)');
		if (o.format === 'mvt' && !o.decode) throw new Error('footprints: vector tiles need a reader (`decode`)');
		this.kinds = o.kinds ? { ...o.kinds } : null;
		this.group = new THREE.Group();
		this.group.name = 'footprints';
		this.requests = o.requests ?? new WorldRequests();
		this.ownsRequests = !o.requests;
		this.requestScope = this.requests.scope('map');
	}

	/** the scene was laid out about another origin: the built tiles carried there in one rigid move (cityModelTiles') */
	setFrame(next: Frame) {
		if (next === this.o.frame) return;
		const m = new this.THREE.Matrix4().set(...(rigid(this.o.frame, next) as Parameters<THREE_NS.Matrix4['set']>));
		for (const t of this.tiles.values()) t.group?.applyMatrix4(m);
		this.o.frame = next;
	}

	/** format 'mvt': each wanted tile read but not yet standing on finer ground than now answers at its centre, nearest
	 * first, GROUND_BUDGET_MS of them per frame; while more wait, another frame is asked for */
	private ground() {
		const ground = this.o.ground, kinds = this.kinds;
		if (!ground || !kinds) return;
		const t0 = performance.now();
		let built = false, more = false;
		for (const k of this.wanted) {
			const t = this.tiles.get(k);
			if (!t?.flat) continue;
			const [z, x, y] = k.split('/').map(Number);
			if (t.group && t.groundZ !== undefined) {
				const b = tileLonLat(z, x, y);
				const now = ground((b.n + b.s) / 2, (b.w + b.e) / 2);
				if (!now || now.z <= t.groundZ) continue;
			}
			if (built && performance.now() - t0 > GROUND_BUDGET_MS) { more = true; break; }
			const g = groundedTile(z, x, y, t.flat, ground, kinds);
			if (!g) { t.noGround = this.o.groundSettled!(); continue; }
			t.noGround = false;
			t.group?.removeFromParent(); disposeGroup(t.group);
			t.group = buildMapTile(this.THREE, this.o.frame, g.tile);
			lookOfTile(t.group, this.solid);
			t.groundZ = g.groundZ;
			t.labels = [];
			t.state = 'ready';
			built = true;
		}
		if (built) this.version++;
		if (more) this.o.onChange?.();
	}

	get stats() {
		let ready = 0, loading = 0, failed = 0, ungrounded = 0;
		const groundSettled = this.o.groundSettled?.() ?? false;
		for (const k of this.wanted) {
			const t = this.tiles.get(k);
			const unbuilt = !!t?.flat && t.groundZ === undefined;
			// a vector tile drawn with other layers than now chosen is still being built
			if (t?.state === 'ready' && !unbuilt) ready++;
			else if (t?.state === 'failed') failed++;
			// read, but no ground under it from a terrain that has settled (RECON-UI's ea22 note 3): answered, as a
			// refused tile is. ground() still tries it each update, so it stands if the terrain later answers there
			else if (unbuilt && t.noGround && groundSettled) ungrounded++;
			else loading++;
		}
		return { wanted: this.wanted.length, ready, loading, failed, ungrounded };
	}

	/** settled once nothing it wants is still in flight (a refused tile, or one with no ground, counts as answered) */
	get settled() {
		return this.stats.loading === 0;
	}

	update(cam: Vec3, view?: View) {
		if (this.disposed) return;
		this.tick++;
		const sel = selectMapTiles(this.o.frame, cam, this.o.radiusM ?? 2500, this.o.maxTiles ?? 60, view, this.o.groundAt);
		this.wanted = sel.map(([x, y]) => `${Z}/${x}/${y}`);
		for (const k of this.wanted) {
			const t = this.tiles.get(k);
			if (t) t.used = this.tick;
		}
		this.pump();
		this.ground();
		this.compose();
		this.evict();
	}

	private pump() {
		this.requests.reconcile(this.requestScope, this.wanted.map((key, priority) => {
			const [z, x, y] = key.split('/').map(Number);
			const t: Entry = this.tiles.get(key) ?? { key, state: 'loading', used: this.tick };
			this.tiles.set(key, t);
			const url = this.o.tileUrl.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
			return {
				id: key, label: `OpenStreetMap ${key}`, kind: 'map' as const, url, priority, cacheable: true,
				run: async (signal: AbortSignal, requestId: string) => {
					const r = await responseOrThrow(url, signal, { headers: requestHeaders(url, undefined, requestId) });
					if (this.o.format === 'mvt') {
						// read off the renderer's thread (o.decode); stood on the ground by the next update, once the
						// terrain answers under it (ground())
						const flat = await this.o.decode!(await r.arrayBuffer(), z, x, y);
						signal.throwIfAborted();
						if (this.disposed) return;
						t.flat = flat;
						t.groundZ = undefined;
						return;
					}
					const d = await r.json() as MapTile;
					signal.throwIfAborted();
					if (this.disposed) return;
					t.data = d;
					t.group = buildMapTile(this.THREE, this.o.frame, d, this.replaced);
					lookOfTile(t.group, this.solid);
					t.labels = (d.labels ?? []).filter((l) => l.at[2] != null).map((l) => ({
						id: `${key}|${l.kind}|${l.name}`, name: l.name, kind: l.kind, len: l.len_m,
						p: this.o.frame.fromGeodetic(l.at[0], l.at[1], (l.at[2] as number) + LABEL_LIFT_M)
					}));
					t.state = 'ready'; this.version++;
				},
				onState: (state: import('./worldRequests').RequestState) => {
					if (this.disposed) return;
					if (state === 'cancelled' || state === 'failed') {
						if (!this.wanted.includes(key)) { disposeGroup(t.group); this.tiles.delete(key); }
						else t.state = 'failed';
					} else if (state !== 'loaded') t.state = 'loading';
					this.compose(); this.o.onChange?.();
				}
			};
		}));
	}

	/** the names of every wanted tile that is drawn */
	labels(): TileLabel[] {
		const out: TileLabel[] = [];
		for (const k of this.wanted) {
			const t = this.tiles.get(k);
			if (t?.state === 'ready' && t.labels) out.push(...t.labels);
		}
		return out;
	}

	private compose() {
		const show = new Set<THREE_NS.Object3D>();
		for (const k of this.wanted) {
			const t = this.tiles.get(k);
			if (t?.state === 'ready' && t.group) show.add(t.group);
		}
		for (const c of [...this.group.children]) if (!show.has(c)) this.group.remove(c);
		for (const g of show) if (g.parent !== this.group) this.group.add(g);
	}

	private evict() {
		if (this.tiles.size <= 160) return;
		// a vector tile read and waiting for its ground has nothing in flight either
		const old = [...this.tiles.values()].filter((t) => (t.state !== 'loading' || t.flat) && t.used < this.tick)
			.sort((a, b) => a.used - b.used);
		for (const t of old.slice(0, this.tiles.size - 120)) {
			disposeGroup(t.group);
			this.tiles.delete(t.key);
			this.requests.forget(this.requestScope, t.key);
		}
	}

	dispose() {
		this.disposed = true;
		this.requests.release(this.requestScope);
		if (this.ownsRequests) this.requests.dispose();
		for (const t of this.tiles.values()) disposeGroup(t.group);
		this.tiles.clear();
		this.group.removeFromParent();
	}
}

function disposeGroup(g?: THREE_NS.Group) {
	g?.traverse((o) => {
		const m = o as THREE_NS.Mesh;
		m.geometry?.dispose();
		(m.material as THREE_NS.Material | undefined)?.dispose?.();
	});
}
