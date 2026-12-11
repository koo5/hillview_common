import { describe, expect, it } from 'vitest';
import { LEVEL_NAMES, QUALITY, QUALITY_LEVELS, SOFTWARE, antialiased, atLevel, effectiveDrawMiB, effectiveQuality,
	initialQuality, levelOf, namesCheckDue, qualitySaid, readQuality, terrainTilesOf } from './sceneQuality';

describe('scene quality', () => {
	it('on a box drawing in software, auto draws at the software level; as chosen, as chosen', () => {
		const q = { ...initialQuality(), deviceProfile: 'auto' as const, movingScale: 1, terrainTiles: 1 };
		expect(effectiveQuality(q, false)).toBe(q);
		expect(effectiveQuality(q, null)).toBe(q);
		expect(levelOf(effectiveQuality(q, true))).toBe(SOFTWARE.level);
		expect(effectiveQuality({ ...q, solidBuildings: true }, true).solidBuildings).toBe(true);
		expect(effectiveQuality({ ...q, deviceProfile: 'chosen' }, true)).toMatchObject({ movingScale: 1, terrainTiles: 1 });
		expect(effectiveDrawMiB(256, q, true)).toBe(QUALITY_LEVELS[SOFTWARE.level].pointsCapMiB);
		expect(effectiveDrawMiB(16, q, true)).toBe(16);
		expect(effectiveDrawMiB(256, q, false)).toBe(256);
		expect(effectiveDrawMiB(256, { ...q, deviceProfile: 'chosen' }, true)).toBe(256);
		// the lowest level chosen by hand caps the points as auto does there
		expect(effectiveDrawMiB(256, atLevel(q, 'lowest'), false)).toBe(QUALITY_LEVELS.lowest.pointsCapMiB);
	});

	it('reads a kept choice field by field: one not offered is the default, the rest stay', () => {
		const d = initialQuality();
		const other = (list: readonly number[], v: number) => list.find((x) => x !== v)!;
		const chosen = { deviceProfile: 'chosen', movingScale: other(QUALITY.movingScale, d.movingScale),
			stillScale: other(QUALITY.stillScale, d.stillScale), antialias: 'off',
			namesCheckMs: other(QUALITY.namesCheckMs, d.namesCheckMs), terrainTiles: other(QUALITY.terrainTiles, d.terrainTiles),
			terrainFalloff: other(QUALITY.terrainFalloff, d.terrainFalloff),
			terrainCoarserMoving: !d.terrainCoarserMoving, photoDetail: other(QUALITY.photoDetail, d.photoDetail),
			pointsCapMiB: other(QUALITY.pointsCapMiB, d.pointsCapMiB),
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

	it('halves the terrain tiles only while moving, and only when chosen', () => {
		const q = { ...initialQuality(), terrainTiles: 0.75, terrainCoarserMoving: true };
		expect([terrainTilesOf(q, false), terrainTilesOf(q, true)]).toEqual([0.75, 0.375]);
		expect(terrainTilesOf({ ...q, terrainCoarserMoving: false }, true)).toBe(0.75);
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
		const q = { deviceProfile: 'auto' as const, movingScale: 0.5, stillScale: 0.75, antialias: 'auto' as const,
			namesCheckMs: 200, terrainTiles: 0.5, terrainFalloff: 1.5, terrainCoarserMoving: true, photoDetail: 0.5,
			pointsCapMiB: 32, solidBuildings: true };
		expect(qualitySaid(q, false)).toBe(
			'profile-auto+move0.5+still0.75+no-aa+names200ms+tiles0.5-coarser-moving+falloff1.5+photo0.5+points32+solid-buildings');
	});

	it('a level sets every detail choice to one it offers, keeps the rest, and is chosen by hand', () => {
		const q = { ...initialQuality(), solidBuildings: true, terrainFalloff: 1 };
		for (const name of LEVEL_NAMES) {
			const at = atLevel(q, name);
			expect(levelOf(at)).toBe(name);
			expect(at).toMatchObject({ solidBuildings: true, terrainFalloff: 1, deviceProfile: 'chosen' });
			for (const [k, v] of Object.entries(QUALITY_LEVELS[name]))
				if (k in QUALITY) expect((QUALITY as Record<string, readonly number[]>)[k]).toContain(v);
		}
		expect(levelOf({ ...atLevel(q, 'low'), photoDetail: 1 })).toBeNull();
	});

	it('levels go from lowest to highest: no choice spends less at a higher level', () => {
		const spend = (name: (typeof LEVEL_NAMES)[number]) => {
			const l = QUALITY_LEVELS[name];
			return [l.movingScale, l.stillScale, -l.namesCheckMs, l.terrainTiles, l.terrainCoarserMoving ? 0 : 1, l.photoDetail,
				l.pointsCapMiB || Infinity];
		};
		for (let i = 1; i < LEVEL_NAMES.length; i++)
			spend(LEVEL_NAMES[i]).forEach((v, k) => expect(v).toBeGreaterThanOrEqual(spend(LEVEL_NAMES[i - 1])[k]));
	});
});
