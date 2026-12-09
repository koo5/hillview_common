import { expect, it } from 'vitest';
import { atlasStats, statsReporter, type SceneStats } from './sceneStats';

const sadska = { town: { label: 'Sadská' }, key: 'aaaaaaaaaaaaaaaa', resolution: 'full' as const };
const cloud = (points: number) => ({ summary: { points, geometryBytes: points * 24, decodedBytes: points * 16, limited: 0 },
	idle: true });
const atlas = (points: number) => atlasStats('pin-full-aaaaaaaaaaaaaaaa', 256, cloud(points), [sadska], null);

it('reports a change once, however many frames repeat it', () => {
	const said: SceneStats[] = [];
	const report = statsReporter((s) => said.push(s));
	report({ settled: false, atlas: null });
	report({ settled: false, atlas: null });
	report({ settled: false, atlas: atlas(10) });
	report({ settled: false, atlas: atlas(10) });
	report({ settled: true, atlas: atlas(10) });
	expect(said.map((s) => [s.settled, s.atlas?.points ?? null])).toEqual([[false, null], [false, 10], [true, 10]]);
});

it('names a chosen channel before its cloud opens, with nothing drawn, and why it failed to open', () => {
	expect(atlasStats(null, 256, null, [], null)).toBeNull();
	const waiting = atlasStats('prod', 256, null, [sadska], null);
	expect(waiting).toMatchObject({ channel: 'prod', opened: false, versions: [], points: 0, idle: false, error: null });
	expect(atlasStats('prod', 256, null, [], 'atlas: 404')?.error).toBe('atlas: 404');
	expect(atlas(10)).toMatchObject({ opened: true, points: 10, idle: true,
		versions: [{ town: 'Sadská', key: 'aaaaaaaaaaaaaaaa', resolution: 'full' }] });
});
