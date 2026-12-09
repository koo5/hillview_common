import type * as THREE_NS from 'three';
import type {CopcNode} from './copcSource';
import type {Vec3} from './geodesy';

/** Rank requested detail across depths, after the initial one-node overview.
 * A shallow distant node must not precede a deeper nearby surface simply because
 * of its octree level. Keep coarse off-screen coverage last, never as a download
 * barrier in front of visible detail. Eligibility/density thresholds are unchanged.
 */
export function planWorldView(nodes:CopcNode[],
 measure:(node:CopcNode)=>{visible:boolean;distance:number;pixels:number}) {
 return rankWorldView(nodes,measure).map(r=>r.node);
}

/** planWorldView's plan with what ranked each node: in view, and how far (metres, in the tree's frame). */
export type RankedNode={node:CopcNode;index:number;visible:boolean;distance:number};
export function rankWorldView(nodes:CopcNode[],
 measure:(node:CopcNode)=>{visible:boolean;distance:number;pixels:number}):RankedNode[] {
 const ranked=nodes.map((node,index)=>({node,index,...measure(node)}))
  .filter(r=>r.node.depth<=1||(r.visible&&r.pixels>=64));
 ranked.sort(byRank);
 return ranked.map(({node,index,visible,distance})=>({node,index,visible,distance}));
}

const byRank=(a:{node:CopcNode;index:number;visible:boolean;distance:number},b:typeof a)=>
 Number(b.visible)-Number(a.visible)||a.distance-b.distance||a.node.depth-b.node.depth||a.index-b.index;

/** Several trees' plans as one: the same rule across them (in view first, then nearer, then coarser), so one budget
 * holds what the camera most needs whichever tree it is in. Distances are metres from one camera, each measured in
 * its own tree's frame, so they compare. Ties keep each plan's own order, the earlier plan first. */
export function mergeWorldPlans<T>(plans:{ranked:RankedNode[];tag:T}[]):{node:CopcNode;tag:T}[] {
 const all=plans.flatMap((p,plan)=>p.ranked.map((r,rank)=>({...r,plan,rank,tag:p.tag})));
 all.sort((a,b)=>Number(b.visible)-Number(a.visible)||a.distance-b.distance||a.node.depth-b.node.depth||
  a.plan-b.plan||a.rank-b.rank);
 return all.map(r=>({node:r.node,tag:r.tag}));
}


/** Publish nearby detail before grouping the small trailing blocks into bulk
 * geometry updates. Raw point and decoder/concurrency bounds stay unchanged. */
export function worldBatch(priorityPoints:number,hasCloud:boolean){
 return {maxNodes:hasCloud?(priorityPoints<200000?12:64):1,
  rawPoints:Math.max(400000,Math.min(2000000,priorityPoints*2)),
  separateNear:priorityPoints<200000};
}


/** How the camera sees each node, for planWorldView: in its frustum (reversed-Z aware), how far its box
 * is, how many pixels its bounding sphere spans. `offset` carries the tree's file coordinates into the
 * scene; `heightPx` is the drawing buffer's height in device pixels. `nearGroups` holds each measured
 * node's distance group (log2 metres, -1 off screen), which worldBatch keeps apart near the camera. */
export function cameraMeasure(THREE: typeof THREE_NS, camera: THREE_NS.PerspectiveCamera, offset: Vec3,
	heightPx: number, reversed: boolean) {
	camera.updateMatrixWorld();
	const matrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
	const frustum = new THREE.Frustum().setFromProjectionMatrix(matrix, THREE.WebGLCoordinateSystem, reversed);
	const at = new THREE.Vector3(...offset);
	const box = new THREE.Box3(), sphere = new THREE.Sphere();
	const factor = heightPx / (2 * Math.tan(((camera.fov / 2) * Math.PI) / 180));
	const nearGroups = new Map<string, number>();
	const measure = (node: CopcNode) => {
		box.min.set(node.bounds[0], node.bounds[1], node.bounds[2]).add(at);
		box.max.set(node.bounds[3], node.bounds[4], node.bounds[5]).add(at);
		box.getBoundingSphere(sphere);
		// The bounding sphere can enclose the eye even when a large voxel is far
		// away diagonally. Distance to its box preserves actual spatial priority.
		const distance = Math.max(1, box.distanceToPoint(camera.position));
		const projectedDistance = Math.max(1, camera.position.distanceTo(sphere.center) - sphere.radius);
		const visible = frustum.intersectsBox(box);
		nearGroups.set(node.key, visible ? Math.floor(Math.log2(distance)) : -1);
		return { visible, distance, pixels: sphere.radius * 2 * factor / projectedDistance };
	};
	return { measure, nearGroups };
}

/** The camera actually shown, including flight. Altitude is WGS84 ellipsoidal metres, as earth serves it. */
export interface WorldView {
	lat: number;
	lon: number;
	altitude: number;
	bearing: number;
	pitch: number;
	fov: number;
}

/** A VIEW LINK'S CAMERA, one codec for every host: each host writes and reads the same six values, so one link is one
 * view in all of them. A host adds its own values beside them. */
export const WORLD_VIEW_DEFAULTS = { pitch: -5, fov: 55 } as const;

/** The view's values for a link, at the precisions the app's link has always had (decimals: about 1 mm of latitude,
 * 1 cm of altitude, 1e-4 degree of turn). */
export function worldViewParams(view: WorldView): Record<keyof WorldView, string> {
	return {
		lat: view.lat.toFixed(8),
		lon: view.lon.toFixed(8),
		altitude: view.altitude.toFixed(2),
		bearing: view.bearing.toFixed(4),
		pitch: view.pitch.toFixed(4),
		fov: view.fov.toFixed(4)
	};
}

/** A link's camera: each value that is there, a number, and within what it can mean; any other is absent, never
 * clamped. Pitch and fov fall back on the usual first view; the rest stay the host's to choose (its own location). */
export function readWorldView(params: URLSearchParams): Partial<WorldView> & { pitch: number; fov: number } {
	const within = (key: keyof WorldView, lo: number, hi: number): number | undefined => {
		const raw = params.get(key);
		if (raw === null || raw.trim() === '') return undefined;
		const n = Number(raw);
		return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined;
	};
	const view: Partial<WorldView> = {
		lat: within('lat', -90, 90),
		lon: within('lon', -180, 180),
		altitude: within('altitude', -Infinity, Infinity),
		bearing: within('bearing', -Infinity, Infinity)
	};
	const present = Object.fromEntries(Object.entries(view).filter(([, v]) => v !== undefined)) as Partial<WorldView>;
	return {
		...present,
		pitch: within('pitch', -90, 90) ?? WORLD_VIEW_DEFAULTS.pitch,
		fov: within('fov', 0.1, 120) ?? WORLD_VIEW_DEFAULTS.fov
	};
}
