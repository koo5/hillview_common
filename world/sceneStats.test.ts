import { expect, it } from 'vitest';
import { statsReporter, type SceneStats } from './sceneStats';

const atlas = (points: number): SceneStats['atlas'] => ({ channel: 'pin-full-aaaaaaaaaaaaaaaa', budgetMiB: 256,
	versions: [{ town: 'Sadská', key: 'aaaaaaaaaaaaaaaa', resolution: 'full' }], points, geometryBytes: points * 24,
	decodedBytes: points * 16, limited: 0, idle: true, error: null });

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
