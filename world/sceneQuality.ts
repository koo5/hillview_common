/**
 * How much the scene spends on a frame (ea31), a viewer's choice kept with the layers: a box drawing in software wants
 * less than a workstation. Most of it is spent while the view moves, so several choices apply only then and the
 * frame after the view rests is drawn in full.
 */

export type Antialias = 'auto' | 'on' | 'off';

export type SceneQuality = {
	/** the resolution while the view moves, as a fraction of the full; 1 keeps it */
	movingScale: number;
	/** smoothed edges; `auto` is off where the frame is drawn in software. Read when the scene starts */
	antialias: Antialias;
	/** place names judged against the scene on every frame, or once the view rests (they keep the last verdict) */
	namesAtRest: boolean;
	/** the terrain's detail, a share of its tile budget (TerrainTiles.setDetail): fewer, coarser tiles */
	terrainDetail: number;
	/** the terrain at half that detail while the view moves (its coarser tiles load as it moves) */
	terrainCoarserMoving: boolean;
	/** the aerial photo's detail: 1 as the screen needs it, 0.5 a zoom coarser, 0.25 two */
	photoDetail: number;
	/** OSM buildings' walls drawn solid, not see-through */
	solidBuildings: boolean;
};

/** the choices offered */
export const QUALITY = {
	movingScale: [1, 0.75, 0.5, 0.35],
	terrainDetail: [1, 0.75, 0.5, 0.35],
	photoDetail: [1, 0.5, 0.25]
} as const;

/** Off while moving by default: measured (ea31, 12-09), the coarser tiles were not loaded during a flight, so the finer
 * ones stayed drawn and the coarser only added loads */
export function initialQuality(): SceneQuality {
	return { movingScale: 0.75, antialias: 'auto', namesAtRest: true, terrainDetail: 1, terrainCoarserMoving: false,
		photoDetail: 1, solidBuildings: false };
}

const among = (list: readonly number[], v: unknown, d: number) => (list as readonly unknown[]).includes(v) ? (v as number) : d;
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);

/** a kept choice read back field by field: one no longer offered is the default, the others stay as chosen */
export function readQuality(saved: unknown): SceneQuality {
	const d = initialQuality();
	const v = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<keyof SceneQuality, unknown>>;
	return {
		movingScale: among(QUALITY.movingScale, v.movingScale, d.movingScale),
		antialias: v.antialias === 'on' || v.antialias === 'off' || v.antialias === 'auto' ? v.antialias : d.antialias,
		namesAtRest: bool(v.namesAtRest, d.namesAtRest),
		terrainDetail: among(QUALITY.terrainDetail, v.terrainDetail, d.terrainDetail),
		terrainCoarserMoving: bool(v.terrainCoarserMoving, d.terrainCoarserMoving),
		photoDetail: among(QUALITY.photoDetail, v.photoDetail, d.photoDetail),
		solidBuildings: bool(v.solidBuildings, d.solidBuildings)
	};
}

/** whether the frame is antialiased, `auto` resolved by whether it is drawn in software (null: not known, on) */
export function antialiased(choice: Antialias, software: boolean | null): boolean {
	return choice === 'auto' ? software !== true : choice === 'on';
}

/** the terrain's detail while moving or at rest */
export function terrainDetailOf(q: SceneQuality, moving: boolean): number {
	return moving && q.terrainCoarserMoving ? q.terrainDetail / 2 : q.terrainDetail;
}

/** the choices as drawn, short (a perf report's) */
export function qualitySaid(q: SceneQuality, antialias: boolean): string {
	return [`move${q.movingScale}`, antialias ? 'aa' : 'no-aa', q.namesAtRest ? 'names-at-rest' : 'names-always',
		`terrain${q.terrainDetail}${q.terrainCoarserMoving ? '-coarser-moving' : ''}`, `photo${q.photoDetail}`,
		q.solidBuildings ? 'solid-buildings' : 'clear-buildings'].join('+');
}
