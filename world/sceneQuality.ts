/**
 * How much the scene spends on a frame (ea31), a viewer's choice kept with the layers: a box drawing in software wants
 * less than a workstation. Some choices apply only while the view moves; the frame after it rests is drawn in full.
 */

export type Antialias = 'auto' | 'on' | 'off';

export type SceneQuality = {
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
	return { movingScale: 0.75, antialias: 'auto', namesCheckMs: 1000, terrainFalloff: 1, terrainCoarserMoving: false,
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
	return [`move${q.movingScale}`, antialias ? 'aa' : 'no-aa', `names${q.namesCheckMs}ms`,
		`falloff${q.terrainFalloff}${q.terrainCoarserMoving ? '-coarser-moving' : ''}`, `photo${q.photoDetail}`,
		q.solidBuildings ? 'solid-buildings' : 'clear-buildings'].join('+');
}
