import { describe, expect, it } from 'vitest';
import { BENCH_FAR_SETTLE_MS, BENCH_FOV_DEG, BENCH_MOVES, BENCH_SETS, benchSummary, benchTag } from './sceneBench';
import { REF_VIEW } from './terrainTiles';
import { defaultLayers } from './sceneLayers';
import { initialQuality } from './sceneQuality';
import type { ScenePerf } from './framePerf';

describe('the perf test', () => {
	it('each set changes only a copy of the layers, and each says something apart from the viewer\'s own', () => {
		const own = defaultLayers(['prod']);
		const said = new Set<string>();
		for (const s of BENCH_SETS) {
			const copy = structuredClone(own);
			s.apply(copy);
			said.add(JSON.stringify([copy, s.host ?? null]));
		}
		expect(own).toEqual(defaultLayers(['prod']));
		// every set differs from the others, 'as chosen' (auto) from 'defaults' (chosen) too
		expect(said.size).toBe(BENCH_SETS.length);
	});

	it('the sets measure the levers: before, half the tiles, half the resolution, no names, no OSM, fewer points', () => {
		const apply = (name: string) => {
			const l = defaultLayers(['prod']);
			BENCH_SETS.find((s) => s.name === name)!.apply(l);
			return l;
		};
		expect(apply('before ea31').quality).toMatchObject({ movingScale: 1, namesCheckMs: 0, terrainCoarserMoving: false });
		expect(apply('defaults, half the tiles').quality.terrainTiles).toBe(0.5);
		expect(apply('defaults, half resolution moving').quality.movingScale).toBe(0.5);
		expect(apply('defaults, no names').names).toBe(false);
		expect(apply('defaults, no OSM')).toMatchObject({ osmBuildings: false, osmRoads: false, osmWalls: false, osmWater: false });
		expect(apply('defaults, points drawn 32 MiB').atlasMiB).toBe(32);
		expect(apply('defaults').quality).toEqual({ ...initialQuality(), deviceProfile: 'chosen' });
	});

	it('measures at the reference view the terrain is reckoned for, whatever the viewer zoomed to', () => {
		expect(BENCH_FOV_DEG).toBe(REF_VIEW.fovY);
	});

	it('tags a move and sums a run up, saying where no burst came', () => {
		expect(benchTag('r1', 'defaults', 'fly', false)).toBe('r1|defaults|fly|settled');
		expect(benchTag('r1', 'defaults', 'fly', true)).toBe('r1|defaults|fly|loading');
		const perf = { frames: 40, gapP50: 16.6, gapP95: 33.3 } as ScenePerf;
		const rows = benchSummary([{ set: 'defaults', move: 'turn', loading: false, perf },
			{ set: 'defaults', move: 'fly', loading: false, perf: null }, { set: 'defaults', move: 'rise', loading: true, perf }]);
		expect(rows).toEqual([{ set: 'defaults', cells: ['40 fr, 17/33 ms', '—', '40 fr, 17/33 ms *', '—', '—'] }]);
		const far = benchSummary([{ set: 'd', move: 'far', loading: false, perf, settleMs: 12_340 },
			{ set: 'e', move: 'far', loading: false, perf, settleMs: null }]);
		expect(far.map((r) => r.cells.at(-1))).toEqual(['settled in 12.3 s', `not settled in ${BENCH_FAR_SETTLE_MS / 1000} s`]);
		expect(rows[0].cells.length).toBe(BENCH_MOVES.length);
	});
});
