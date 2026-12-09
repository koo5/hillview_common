import { describe, expect, it } from 'vitest';
import { QUALITY, antialiased, initialQuality, qualitySaid, readQuality, terrainDetailOf } from './sceneQuality';

describe('scene quality', () => {
	it('reads a kept choice field by field: one not offered is the default, the rest stay', () => {
		const d = initialQuality();
		const chosen = { movingScale: QUALITY.movingScale.find((s) => s !== d.movingScale)!, antialias: 'off',
			namesAtRest: !d.namesAtRest, terrainDetail: QUALITY.terrainDetail.find((t) => t !== d.terrainDetail)!,
			terrainCoarserMoving: !d.terrainCoarserMoving, photoDetail: QUALITY.photoDetail.find((p) => p !== d.photoDetail)!,
			solidBuildings: !d.solidBuildings };
		expect(readQuality(chosen)).toEqual(chosen);
		expect(readQuality({ ...chosen, movingScale: 0.6, antialias: 'sometimes', terrainDetail: '0.5' }))
			.toEqual({ ...chosen, movingScale: d.movingScale, antialias: d.antialias, terrainDetail: d.terrainDetail });
		for (const none of [undefined, null, 'x', 3]) expect(readQuality(none)).toEqual(d);
	});

	it('auto antialiasing is off only where the frame is drawn in software', () => {
		expect(antialiased('auto', true)).toBe(false);
		expect(antialiased('auto', false)).toBe(true);
		expect(antialiased('auto', null)).toBe(true);
		expect(antialiased('on', true)).toBe(true);
		expect(antialiased('off', false)).toBe(false);
	});

	it('halves the terrain detail only while moving, and only when chosen', () => {
		const q = { ...initialQuality(), terrainDetail: 0.5, terrainCoarserMoving: true };
		expect([terrainDetailOf(q, false), terrainDetailOf(q, true)]).toEqual([0.5, 0.25]);
		expect(terrainDetailOf({ ...q, terrainCoarserMoving: false }, true)).toBe(0.5);
	});

	it('says the choices as drawn', () => {
		const q = { movingScale: 0.5, antialias: 'auto' as const, namesAtRest: true, terrainDetail: 0.5,
			terrainCoarserMoving: true, photoDetail: 0.5, solidBuildings: true };
		expect(qualitySaid(q, false)).toBe('move0.5+no-aa+names-at-rest+terrain0.5-coarser-moving+photo0.5+solid-buildings');
	});
});
