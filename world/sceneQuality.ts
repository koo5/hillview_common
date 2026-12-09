/**
 * How much the scene spends on a frame (ea31), a viewer's choice kept with the layers: a box drawing in software wants
 * less than a workstation. Some choices apply only while the view moves; the frame after it rests is drawn in full.
 */

export type Antialias = 'auto' | 'on' | 'off';

export type SceneQuality = {
	/** `auto`: on a box drawing in software, the scene caps what it spends (SOFTWARE); `chosen`: as chosen everywhere */
	deviceProfile: 'auto' | 'chosen';
	/** the resolution while the view moves, as a fraction of the full; 1 keeps it */
	movingScale: number;
	/** smoothed edges; `auto` is off where the frame is drawn in software. Read when the scene starts */
	antialias: Antialias;
	/** how often at most the place names are checked against the scene (which the hills hide), ms; 0 every frame.
	 * A check draws the frame where its depth can be read and probes it; frames between keep the last verdicts, and
	 * the view at rest is always checked once */
	namesCheckMs: number;
	/** how steeply the terrain's detail falls with distance (apparent: a zoomed view's far ridge counts as near); 0
	 * none. The near ground keeps its detail */
	terrainFalloff: number;
	/** the terrain's falloff a step steeper while the view moves (its coarser tiles load as it moves) */
	terrainCoarserMoving: boolean;
	/** the aerial photo's detail: 1 as the screen needs it, 0.5 a zoom coarser, 0.25 two */
	photoDetail: number;
	/** OSM buildings' walls drawn solid, not see-through */
	solidBuildings: boolean;
};

/** the choices offered */
export const QUALITY = {
	movingScale: [1, 0.75, 0.5, 0.35],
	namesCheckMs: [0, 200, 1000, 5000, 10000],
	terrainFalloff: [0, 0.5, 1, 1.5],
	photoDetail: [1, 0.5, 0.25]
} as const;

/** a step of the falloff, as coarser-while-moving takes it */
const FALLOFF_STEP = 0.5;

/** Coarser-while-moving is off by default: measured (ea31, 12-09), its coarser tiles were not loaded during a flight,
 * so the finer ones stayed drawn and the coarser only added loads. A falloff of 1: from a street at Brandýs it selects
 * 164 tiles instead of the budget's 219, with more of them near (0.5 only moves the budget nearer, 1.5 takes 131) */
export function initialQuality(): SceneQuality {
	return { deviceProfile: 'auto', movingScale: 0.75, antialias: 'auto', namesCheckMs: 1000, terrainFalloff: 1,
		terrainCoarserMoving: false, photoDetail: 1, solidBuildings: false };
}

/**
 * WHAT A BOX DRAWING IN SOFTWARE IS HELD TO under `auto` (ea31, measured 12-09 in SwiftShader at Brandýs): the atlas
 * at 256 MiB drew 4.6 M points with frames 3.7 s apart, at 32 MiB 0.79 s; half the resolution while moving cut a
 * frame by about a quarter against 0.75; the steepest terrain falloff takes 131 tiles where the budget took 219. Each is
 * a cap: a viewer who chose less keeps it.
 */
export const SOFTWARE = { drawMiB: 32, movingScale: 0.5, terrainFalloff: 1.5 } as const;

/** the choices as they apply on this box: under `auto`, capped where the frame is drawn in software */
export function effectiveQuality(q: SceneQuality, software: boolean | null): SceneQuality {
	if (q.deviceProfile !== 'auto' || software !== true) return q;
	return { ...q, movingScale: Math.min(q.movingScale, SOFTWARE.movingScale),
		terrainFalloff: Math.max(q.terrainFalloff, SOFTWARE.terrainFalloff) };
}

/** the atlas's draw budget as it applies on this box (the held one is never capped: it costs the page, not the GPU) */
export function effectiveDrawMiB(chosen: number, q: SceneQuality, software: boolean | null): number {
	return q.deviceProfile === 'auto' && software === true ? Math.min(chosen, SOFTWARE.drawMiB) : chosen;
}

const among = (list: readonly number[], v: unknown, d: number) => (list as readonly unknown[]).includes(v) ? (v as number) : d;
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);

/** a kept choice read back field by field: one no longer offered is the default, the others stay as chosen */
export function readQuality(saved: unknown): SceneQuality {
	const d = initialQuality();
	const v = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<keyof SceneQuality, unknown>>;
	return {
		deviceProfile: v.deviceProfile === 'auto' || v.deviceProfile === 'chosen' ? v.deviceProfile : d.deviceProfile,
		movingScale: among(QUALITY.movingScale, v.movingScale, d.movingScale),
		antialias: v.antialias === 'on' || v.antialias === 'off' || v.antialias === 'auto' ? v.antialias : d.antialias,
		namesCheckMs: among(QUALITY.namesCheckMs, v.namesCheckMs, d.namesCheckMs),
		terrainFalloff: among(QUALITY.terrainFalloff, v.terrainFalloff, d.terrainFalloff),
		terrainCoarserMoving: bool(v.terrainCoarserMoving, d.terrainCoarserMoving),
		photoDetail: among(QUALITY.photoDetail, v.photoDetail, d.photoDetail),
		solidBuildings: bool(v.solidBuildings, d.solidBuildings)
	};
}

/** whether the frame is antialiased, `auto` resolved by whether it is drawn in software (null: not known, on) */
export function antialiased(choice: Antialias, software: boolean | null): boolean {
	return choice === 'auto' ? software !== true : choice === 'on';
}

/** the terrain's falloff while moving or at rest */
export function terrainFalloffOf(q: SceneQuality, moving: boolean): number {
	return moving && q.terrainCoarserMoving ? q.terrainFalloff + FALLOFF_STEP : q.terrainFalloff;
}

/** whether this frame checks the names: every frame (0), once the interval since the last check is up, or the first
 * frame at rest after a moving one */
export function namesCheckDue(q: SceneQuality, now: number, checkedAt: number, moving: boolean, movedAt: number): boolean {
	return q.namesCheckMs === 0 || now - checkedAt >= q.namesCheckMs || (!moving && checkedAt < movedAt);
}

/** the choices as drawn, short (a perf report's) */
export function qualitySaid(q: SceneQuality, antialias: boolean): string {
	return [`profile-${q.deviceProfile}`, `move${q.movingScale}`, antialias ? 'aa' : 'no-aa', `names${q.namesCheckMs}ms`,
		`falloff${q.terrainFalloff}${q.terrainCoarserMoving ? '-coarser-moving' : ''}`, `photo${q.photoDetail}`,
		q.solidBuildings ? 'solid-buildings' : 'clear-buildings'].join('+');
}
