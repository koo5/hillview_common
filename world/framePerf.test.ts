import { describe, expect, it } from 'vitest';
import { BurstMeter, IDLE_MS, MIN_FRAMES, isSoftwareRenderer, perfLine, type BurstPerf } from './framePerf';

const cost = { calls: 10, triangles: 1000, points: 0 };

function meter(longTasks = true) {
	const said: BurstPerf[] = [];
	return { m: new BurstMeter((p) => said.push(p), longTasks), said };
}

describe('BurstMeter', () => {
	it('summarizes a burst once it ends: gaps between frame starts, render time, the costliest frame', () => {
		const { m, said } = meter();
		// 20 frames 16 ms apart, the 11th late by 100 ms; each render takes 4 ms, the 5th 30 ms
		let t = 0;
		for (let i = 0; i < 20; i++) {
			if (i === 10) t += 100;
			m.frame(t, t + (i === 4 ? 30 : 4), i === 7 ? { calls: 50, triangles: 9000, points: 7 } : cost);
			t += 16;
		}
		m.longTask(40, 120);
		expect(said).toEqual([]);
		m.end();
		expect(said).toEqual([{
			// one slow render in 20 is above the p95 (the 19th of 20): only the max says it
			frames: 20, ms: 19 * 16 + 100, gapP50: 16, gapP95: 116, gapMax: 116, cpuP50: 4, cpuP95: 4, cpuMax: 30,
			longTasks: 1, longTaskMs: 120, calls: 50, triangles: 9000, points: 7
		}]);
		m.end();
		expect(said.length).toBe(1);
	});

	it('frames further apart than IDLE_MS stay one burst (the scene says when it rests); too few say nothing', () => {
		const { m, said } = meter();
		const slow = 2 * IDLE_MS;
		for (let i = 0; i < MIN_FRAMES; i++) m.frame(i * slow, i * slow + 2, cost);
		m.end();
		expect(said.map((p) => [p.frames, p.gapP50])).toEqual([[MIN_FRAMES, slow]]);
		for (let i = 0; i < MIN_FRAMES - 1; i++) m.frame(i * 16, i * 16 + 2, cost);
		m.end();
		expect(said.length).toBe(1);
	});

	it('says nothing of long tasks where the browser does not report them', () => {
		const { m, said } = meter(false);
		for (let i = 0; i < MIN_FRAMES; i++) m.frame(i * 16, i * 16 + 2, cost);
		m.end();
		expect(said[0]).toMatchObject({ longTasks: null, longTaskMs: null });
		expect(perfLine(said[0])).not.toContain('long tasks');
	});
});

describe('isSoftwareRenderer', () => {
	it('knows the CPU rasterizers by name', () => {
		for (const name of ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
			'llvmpipe (LLVM 15.0.7, 256 bits)', 'Microsoft Basic Render Driver'])
			expect(isSoftwareRenderer(name), name).toBe(true);
		expect(isSoftwareRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(false);
	});
});
