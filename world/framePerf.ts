/**
 * How the scene keeps up while it moves. A burst is a run of frames whose camera moved, ended when the view rests (the
 * scene's call: IDLE_MS without a moving frame and none waiting, so a slow frame does not end it); each burst of at
 * least MIN_FRAMES is summarized once, for a host's readout or telemetry. The gap between moving frames is what a
 * viewer feels, and the GPU's time shows there too; the CPU time is the scene's own render() call.
 */
export const IDLE_MS = 300;
/** a slow box draws a few frames a second: three already say how slow */
export const MIN_FRAMES = 3;

/** renderer.info of one frame, every pass of it counted */
export type FrameCost = { calls: number; triangles: number; points: number };

export type BurstPerf = {
	frames: number;
	/** from the first moving frame to the last */
	ms: number;
	gapP50: number;
	gapP95: number;
	gapMax: number;
	cpuP50: number;
	cpuP95: number;
	cpuMax: number;
	/** main-thread tasks over 50 ms during the burst; null where the browser does not report them */
	longTasks: number | null;
	longTaskMs: number | null;
	/** the costliest frame's, each counted apart */
	calls: number;
	triangles: number;
	points: number;
};

/** a burst as the scene reports it (onperf): with what was drawn and at what size */
export type ScenePerf = BurstPerf & {
	/** the layers chosen (sceneLayers.layersSaid) */
	layers: string;
	/** what a frame may cost, as chosen (sceneQuality.qualitySaid) */
	quality: string;
	dpr: number;
	/** the browser window, CSS pixels: the page the scene is part of (WxH) */
	viewport: string;
	/** the drawing buffer, pixels */
	width: number;
	height: number;
	/** the frame drawn on the CPU (a software rasterizer); null where the browser does not name its renderer */
	software: boolean | null;
	/** the perf test's run, set and move this burst was made by (sceneBench.benchTag); null outside one */
	bench: string | null;
	/** the perf test's far move: how long its view took to settle, ms (null: it did not, or no such move) */
	settleMs: number | null;
	/** the point cloud as held when the burst ended: `<points> pts`, with `limited <n>` where its budget cut it,
	 * `closed` before it opened, or its error; null with the layer off */
	atlas: string | null;
	/** where a perf test stood, `lat,lon` to a hundredth of a degree (the viewer asked for that run); null outside one */
	at: string | null;
};

/** the nearest-rank percentile of sorted values */
function rank(sorted: readonly number[], p: number): number {
	return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] : 0;
}

const ms = (v: number) => Math.round(v * 10) / 10;

export class BurstMeter {
	private starts: number[] = [];
	private cpu: number[] = [];
	private cost: FrameCost = { calls: 0, triangles: 0, points: 0 };
	private long = { n: 0, ms: 0 };
	private longSeen: boolean;

	/** `longTasksReported`: whether long tasks are observed at all (Chromium) */
	constructor(private onburst: (perf: BurstPerf) => void, longTasksReported: boolean) {
		this.longSeen = longTasksReported;
	}

	/** a frame whose camera moved, its render() from t0 to t1 (performance.now) */
	frame(t0: number, t1: number, cost: FrameCost) {
		this.starts.push(t0);
		this.cpu.push(t1 - t0);
		this.cost = {
			calls: Math.max(this.cost.calls, cost.calls), triangles: Math.max(this.cost.triangles, cost.triangles),
			points: Math.max(this.cost.points, cost.points)
		};
	}

	/** a long task the browser reported, counted if it began inside the burst under way */
	longTask(start: number, duration: number) {
		const first = this.starts[0];
		if (first === undefined || start < first - IDLE_MS) return;
		this.long.n++;
		this.long.ms += duration;
	}

	/** the burst ends (the view has rested IDLE_MS): its summary, if long enough to say anything */
	end() {
		const n = this.starts.length;
		if (n >= MIN_FRAMES) {
			const gaps = this.starts.slice(1).map((t, i) => t - this.starts[i]).sort((a, b) => a - b);
			const cpu = [...this.cpu].sort((a, b) => a - b);
			this.onburst({
				frames: n, ms: Math.round(this.starts[n - 1] - this.starts[0]),
				gapP50: ms(rank(gaps, 0.5)), gapP95: ms(rank(gaps, 0.95)), gapMax: ms(gaps.at(-1) ?? 0),
				cpuP50: ms(rank(cpu, 0.5)), cpuP95: ms(rank(cpu, 0.95)), cpuMax: ms(cpu.at(-1) ?? 0),
				longTasks: this.longSeen ? this.long.n : null, longTaskMs: this.longSeen ? Math.round(this.long.ms) : null,
				...this.cost
			});
		}
		this.starts = [];
		this.cpu = [];
		this.cost = { calls: 0, triangles: 0, points: 0 };
		this.long = { n: 0, ms: 0 };
	}
}

/** a renderer string that names a software rasterizer: the frame is drawn on the CPU */
export function isSoftwareRenderer(name: string): boolean {
	return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

const count = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : `${n}`);

/** the readout's line for the last burst */
export function perfLine(p: BurstPerf): string {
	const long = p.longTasks === null ? '' : ` · ${p.longTasks} long tasks ${p.longTaskMs} ms`;
	return `moving: ${p.frames} frames in ${p.ms} ms, gap p50 ${p.gapP50} p95 ${p.gapP95} max ${p.gapMax} ms · ` +
		`render p50 ${p.cpuP50} p95 ${p.cpuP95} ms${long} · ${count(p.calls)} calls, ${count(p.triangles)} tri, ` +
		`${count(p.points)} pts`;
}
