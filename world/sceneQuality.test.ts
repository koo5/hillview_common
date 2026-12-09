import { describe, expect, it } from 'vitest';
import { QUALITY, antialiased, initialQuality, qualitySaid, readQuality, terrainErrorPx } from './sceneQuality';

describe('scene quality', () => {
	it('reads a kept choice field by field: one not offered is the default, the rest stay', () => {
		const d = initialQuality();
		const chosen = { movingScale: QUALITY.movingScale.find((s) => s !== d.movingScale)!, antialias: 'off',
			namesAtRest: !d.namesAtRest, terrainErrorPx: QUALITY.terrainErrorPx.find((p) => p !== d.terrainErrorPx)!,
			terrainCoarserMoving: !d.terrainCoarserMoving, photoDetail: QUALITY.photoDetail.find((p) => p !== d.photoDetail)!,
			solidBuildings: !d.solidBuildings };
		expect(readQuality(chosen)).toEqual(chosen);
		expect(readQuality({ ...chosen, movingScale: 0.6, antialias: 'sometimes', terrainErrorPx: '4' }))
			.toEqual({ ...chosen, movingScale: d.movingScale, antialias: d.antialias, terrainErrorPx: d.terrainErrorPx });
		for (const none of [undefined, null, 'x', 3]) expect(readQuality(none)).toEqual(d);
	});

	it('auto antialiasing is off only where the frame is drawn in software', () => {
		expect(antialiased('auto', true)).toBe(false);
		expect(antialiased('auto', false)).toBe(true);
		expect(antialiased('auto', null)).toBe(true);
		expect(antialiased('on', true)).toBe(true);
		expect(antialiased('off', false)).toBe(false);
	});

	it('coarsens the terrain only while moving, and only when chosen', () => {
		const q = { ...initialQuality(), terrainErrorPx: 4, terrainCoarserMoving: true };
		expect([terrainErrorPx(q, false), terrainErrorPx(q, true)]).toEqual([4, 8]);
		expect(terrainErrorPx({ ...q, terrainCoarserMoving: false }, true)).toBe(4);
	});

	it('says the choices as drawn', () => {
		const q = { movingScale: 0.5, antialias: 'auto' as const, namesAtRest: true, terrainErrorPx: 4,
			terrainCoarserMoving: true, photoDetail: 0.5, solidBuildings: true };
		expect(qualitySaid(q, false)).toBe('move0.5+no-aa+names-at-rest+terrain4-coarser-moving+photo0.5+solid-buildings');
	});
});
