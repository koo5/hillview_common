/**
 * THE PERF TEST (ea31 B; the operator 12-10: "a 'perf test' button that will show a little overlay that will go
 * through a 'demo'-like process of flying around and stuff repeatedly while toggling the settings you care about ...
 * so i could just reload and click it and you get the stats"). A run goes through BENCH_SETS; for each, the scene
 * settles, then makes each of BENCH_MOVES from the same place, and every move's burst (framePerf) is reported with its
 * run, set and move. The viewer's own choices come back at the end. This module holds what is pure: the sets, the
 * moves and the summary; the scene drives them (WorldScene).
 */
import { atLevel, initialQuality } from './sceneQuality';
import { REF_VIEW } from './terrainTiles';
import type { SceneLayers } from './sceneLayers';
import type { ScenePerf } from './framePerf';

/** what a set asks of the page around the scene (the host's onbenchset): the map hidden, out of the loop */
export type BenchHost = { mapHidden: boolean };
/** one set of choices the run measures, applied on top of the viewer's own (a copy of them), and the page's part */
export type BenchSet = { name: string; apply: (l: SceneLayers) => void; host?: BenchHost };

/** before ea31's choices, as far as a running scene can be set back (antialiasing is read at start only) */
const BEFORE = { movingScale: 1, stillScale: 1, namesCheckMs: 0, terrainTiles: 1, terrainFalloff: 0, terrainCoarserMoving: false,
	photoDetail: 1, solidBuildings: false };

/** the defaults as chosen: under auto, a box without a GPU would draw every set at its own level (SOFTWARE), and the
 * sets would measure one thing */
const chosenDefaults = () => ({ ...initialQuality(), deviceProfile: 'chosen' as const });

export const BENCH_SETS: BenchSet[] = [
	{ name: 'as chosen', apply: () => {} },
	{ name: 'before ea31', apply: (l) => { l.quality = { ...l.quality, ...BEFORE, deviceProfile: 'chosen' }; } },
	{ name: 'defaults', apply: (l) => { l.quality = chosenDefaults(); } },
	{ name: 'defaults, half the tiles', apply: (l) => { l.quality = { ...chosenDefaults(), terrainTiles: 0.5 }; } },
	{ name: 'lowest level', apply: (l) => { l.quality = atLevel(chosenDefaults(), 'lowest'); } },
	{ name: 'defaults, half resolution moving', apply: (l) => { l.quality = { ...chosenDefaults(), movingScale: 0.5 }; } },
	{ name: 'defaults, no names', apply: (l) => { l.quality = chosenDefaults(); l.names = false; } },
	{ name: 'defaults, no OSM', apply: (l) => {
		l.quality = chosenDefaults();
		l.osmBuildings = l.osmRoads = l.osmWalls = l.osmWater = false;
	} },
	{ name: 'defaults, points drawn 32 MiB', apply: (l) => { l.quality = chosenDefaults(); l.atlasMiB = 32; } },
	// the page's own work while the view moves: the same scene with the map left out of the loop
	{ name: 'defaults, map hidden', apply: (l) => { l.quality = chosenDefaults(); }, host: { mapHidden: true } }
];

/** the moves made from the same place in every set: what a viewer does, each long enough for a burst */
export type BenchMove = { name: 'turn' | 'fly' | 'rise' | 'zoom' | 'far'; ms: number };
export const BENCH_MOVES: BenchMove[] = [{ name: 'turn', ms: 2500 }, { name: 'fly', ms: 3000 }, { name: 'rise', ms: 1500 },
	{ name: 'zoom', ms: 3000 }, { name: 'far', ms: 1000 }];
/** where every run stands and which way it faces: a town square with the point cloud, buildings and names around
 * it, so two devices' runs draw the same scene */
export const BENCH_START = { name: 'Brandýs nad Labem', lat: 50.187053, lon: 14.660791, bearing: 0 } as const;
/** the far move's mark: a summit seen from much of Bohemia, faced from the run's place, at the narrowest view
 * (a telephoto picture: the finest terrain and photo far off), then waited for until the scene settles there */
export const BENCH_FAR = { name: 'Ještěd', lat: 50.7325, lon: 14.9846, h: 1012 } as const;
/** the narrowest view (flight.scaledFov's floor) */
export const BENCH_FAR_FOV_DEG = 0.1;
/** how long the far view may take to settle before the run goes on without it */
export const BENCH_FAR_SETTLE_MS = 120_000;
/** how far a zoom move narrows the view, a factor on the field of view: in to it and back out, as a hand zooms to look */
export const BENCH_ZOOM_IN = 4;
/** how long a set may take to settle before its moves start anyway (a box drawing in software may never settle) */
export const BENCH_SETTLE_MS = 30_000;
/** and before each move, back where it started */
export const BENCH_MOVE_SETTLE_MS = 15_000;
/** degrees a turn sweeps per frame of the drag it stands for */
export const BENCH_TURN_DEG = 1.5;
/** the field of view every run measures at, degrees: the reference view the terrain's selection is reckoned for
 * (terrainTiles REF_VIEW), so a viewer zoomed in or out measures what another would (the operator 12-10) */
export const BENCH_FOV_DEG = REF_VIEW.fovY;
/** the pose every run starts each move from, besides the field of view: standing (not flying), this far over the
 * ground, looking this far down; the place and the bearing are the viewer's, which choose what is measured */
export const BENCH_EYE_M = 20;
export const BENCH_PITCH_DEG = -5;

/** a move's report as the run collects it. `loading`: the scene had not settled when the move began (BENCH_SETTLE_MS
 * ran out): its frames carried the load too, so it is no measure of the set alone */
export type BenchResult = { set: string; move: string; loading: boolean; perf: ScenePerf | null;
	/** the far move: how long the view took to settle, ms; null if it did not within BENCH_FAR_SETTLE_MS */
	settleMs?: number | null };

/** the tag a report carries while a move runs (ScenePerf.bench): run, set, move */
export function benchTag(run: string, set: string, move: string, loading: boolean): string {
	return `${run}|${set}|${move}|${loading ? 'loading' : 'settled'}`;
}

/** the overlay's summary: per set, each move's frames and its gaps (median / p95), marked * when the scene was still
 * loading, or that no burst came */
export function benchSummary(results: readonly BenchResult[]): { set: string; cells: string[] }[] {
	const sets = [...new Set(results.map((r) => r.set))];
	return sets.map((set) => ({
		set,
		cells: BENCH_MOVES.map((m) => {
			const r = results.find((x) => x.set === set && x.move === m.name);
			if (r?.settleMs !== undefined)
				return r.settleMs === null ? `not settled in ${BENCH_FAR_SETTLE_MS / 1000} s` : `settled in ${(r.settleMs / 1000).toFixed(1)} s`;
			const p = r?.perf;
			return p ? `${p.frames} fr, ${Math.round(p.gapP50)}/${Math.round(p.gapP95)} ms${r!.loading ? ' *' : ''}` : '—';
		})
	}));
}
