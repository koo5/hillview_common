import { describe, expect, it } from 'vitest';
import { QUALITY, antialiased, initialQuality, namesCheckDue, qualitySaid, readQuality, terrainFalloffOf } from './sceneQuality';

describe('scene quality', () => {
	it('reads a kept choice field by field: one not offered is the default, the rest stay', () => {
		const d = initialQuality();
		const other = (list: readonly number[], v: number) => list.find((x) => x !== v)!;
		const chosen = { movingScale: other(QUALITY.movingScale, d.movingScale), antialias: 'off',
			namesCheckMs: other(QUALITY.namesCheckMs, d.namesCheckMs), terrainFalloff: other(QUALITY.terrainFalloff, d.terrainFalloff),
			terrainCoarserMoving: !d.terrainCoarserMoving, photoDetail: other(QUALITY.photoDetail, d.photoDetail),
			solidBuildings: !d.solidBuildings };
		expect(readQuality(chosen)).toEqual(chosen);
		expect(readQuality({ ...chosen, movingScale: 0.6, antialias: 'sometimes', namesCheckMs: 300, terrainFalloff: '1' }))
			.toEqual({ ...chosen, movingScale: d.movingScale, antialias: d.antialias, namesCheckMs: d.namesCheckMs,
				terrainFalloff: d.terrainFalloff });
		for (const none of [undefined, null, 'x', 3]) expect(readQuality(none)).toEqual(d);
	});

	it('auto antialiasing is off only where the frame is drawn in software', () => {
		expect(antialiased('auto', true)).toBe(false);
		expect(antialiased('auto', false)).toBe(true);
		expect(antialiased('auto', null)).toBe(true);
		expect(antialiased('on', true)).toBe(true);
		expect(antialiased('off', false)).toBe(false);
	});

	it('steepens the falloff only while moving, and only when chosen', () => {
		const q = { ...initialQuality(), terrainFalloff: 1, terrainCoarserMoving: true };
		expect(terrainFalloffOf(q, false)).toBe(1);
		expect(terrainFalloffOf(q, true)).toBeGreaterThan(1);
		expect(terrainFalloffOf({ ...q, terrainCoarserMoving: false }, true)).toBe(1);
	});

	it('checks the names at most every interval, every frame at 0, and once at rest after moving', () => {
		const q = { ...initialQuality(), namesCheckMs: 1000 };
		// moving: due only once the interval is up
		expect(namesCheckDue(q, 1500, 1000, true, 1490)).toBe(false);
		expect(namesCheckDue(q, 2000, 1000, true, 1990)).toBe(true);
		// at rest after a move the last check came before: due at once
		expect(namesCheckDue(q, 1500, 1000, false, 1200)).toBe(true);
		// at rest, checked since the last move: waits for the interval
		expect(namesCheckDue(q, 1500, 1300, false, 1200)).toBe(false);
		expect(namesCheckDue({ ...q, namesCheckMs: 0 }, 1001, 1000, true, 1000)).toBe(true);
	});

	it('says the choices as drawn', () => {
		const q = { movingScale: 0.5, antialias: 'auto' as const, namesCheckMs: 200, terrainFalloff: 1.5,
			terrainCoarserMoving: true, photoDetail: 0.5, solidBuildings: true };
		expect(qualitySaid(q, false)).toBe('move0.5+no-aa+names200ms+falloff1.5-coarser-moving+photo0.5+solid-buildings');
	});
});
