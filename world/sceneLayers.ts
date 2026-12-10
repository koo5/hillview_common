/**
 * What a viewer chose to see in the scene (ea07): the terrain model, the orthophoto, IPR's city models, OpenStreetMap's
 * buildings, roads, walls and water (each its own layer, the operator 2026-11-21), which atlas
 * version, if any, its cameras, and the place names. Kept per viewer by the scene (localStorage); read back field by field, so a saved choice that no
 * longer applies (an atlas channel the app stopped offering, a value from an older page) falls back on its own
 * default and leaves the others as chosen.
 */
import type { TerrainModel } from './earth';
import { DEFAULT_WORLD_POINT_MIB, WORLD_POINT_BUDGETS } from './worldPointBudget';
import { initialPointSizing, readPointSizing, type PointSizing } from './pointSizing';
import { initialQuality, readQuality, type SceneQuality } from './sceneQuality';

/** the names' reach offered: a factor on every cap, or the horizon */
export const NAMES_REACH = [1, 2, 4, 'horizon'] as const;
export type NamesReach = (typeof NAMES_REACH)[number];

export type SceneLayers = {
	/** the terrain model: the ground everything stands on, drawn or not */
	terrain: TerrainModel;
	/** the terrain drawn (its tiles and the globe); hidden, its heights still carry the camera, the readout and OSM */
	terrainShown: boolean;
	ortho: boolean;
	/** IPR's 3D city models (Prague) */
	models: boolean;
	/** street models published by the host */
	authoredModels: boolean;
	/** OpenStreetMap's buildings, roads, walls and water (earth's vector tiles): drawn wherever they are, city models or not */
	osmBuildings: boolean;
	osmRoads: boolean;
	osmWalls: boolean;
	osmWater: boolean;
	/** the atlas channel drawn, or null for none */
	atlas: string | null;
	/** the atlas's DRAW budget, MiB, one of WORLD_POINT_BUDGETS (2026-11-05): what the GPU draws each frame, a view
	 * preference — a phone wants less, a workstation can hold more (sceneQuality caps it on a box drawing in software) */
	atlasMiB: number;
	/** the atlas's HELD budget, MiB, one of WORLD_POINT_BUDGETS (ea31): what the page keeps of the points read, drawn or
	 * not, so a turn back draws them again without reading them again. Costs the page's memory, not the GPU */
	atlasHeldMiB: number;
	/** the atlas's points on screen by their distance: a near size by the eye, a far size from a distance on
	 * (pointSizing.ts; the operator, 2026-11-21) */
	atlasSizing: PointSizing;
	/** the atlas's cameras: every photograph's pose in its town, a colour per solve (off unless chosen) */
	cameras: boolean;
	/** place names (peaks, towers, places) over the scene */
	names: boolean;
	/** how far names reach: a factor on every kind's cap, or to the horizon whatever it costs (ea34: the scene
	 * makes still screenshots too) */
	namesReach: NamesReach;
	/** the height readout: the camera, the ground under it and where that came from, the last landing (2026-11-02) */
	readout: boolean;
	/** the heading tape along the scene's foot: bearings across the view, as the workbench's viewer has it */
	compass: boolean;
	/** how much a frame may cost (sceneQuality.ts) */
	quality: SceneQuality;
};

/** bare ground first (the operator, 2026-11-01): the atlas's points stand on it, and the surface model's roofs and
 * canopy would stand in their way */
export function defaultLayers(channels: readonly string[]): SceneLayers {
	return { terrain: 'bare', terrainShown: true, ortho: true, models: true, authoredModels: false, osmBuildings: true, osmRoads: true, osmWalls: true,
		osmWater: true,
		atlas: channels[0] ?? null, atlasMiB: DEFAULT_WORLD_POINT_MIB, atlasHeldMiB: DEFAULT_WORLD_POINT_MIB, atlasSizing: initialPointSizing(), cameras: false, names: true, namesReach: 1, readout: false, compass: true, quality: initialQuality() };
}

/** The atlas choice when the host offers other channels (the workbench's pins): "none" stays none, a channel still
 * offered stays chosen, and otherwise the first offered is taken, so a host offering one channel chooses it. */
export function followChannels(atlas: string | null, channels: readonly string[]): string | null {
	return atlas === null || channels.includes(atlas) ? atlas : (channels[0] ?? null);
}

/**
 * What the ground is built from: the terrain model's tiles and, when chosen, the aerial photo. The terrain's
 * visibility is not read: hiding it only stops its drawing, where building the ground again would read every
 * terrain tile again and leave the camera, the readout and OSM without heights until they are back. So the photo
 * stays loaded while the terrain is hidden; it is neither drawn nor credited then.
 */
export function groundSources(layers: Pick<SceneLayers, 'ortho'>, urls: { tileUrl: string; orthoUrl?: string } | null):
	{ tileUrl?: string; orthoUrl?: string } {
	return { tileUrl: urls?.tileUrl, orthoUrl: layers.ortho ? urls?.orthoUrl : undefined };
}

export function readLayers(saved: string | null, channels: readonly string[]): SceneLayers {
	const d = defaultLayers(channels);
	let v: Partial<Record<keyof SceneLayers, unknown>> = {};
	try {
		const parsed: unknown = saved === null ? null : JSON.parse(saved);
		if (parsed && typeof parsed === 'object') v = parsed;
	} catch {
		/* not ours: the defaults */
	}
	return {
		terrain: v.terrain === 'bare' || v.terrain === 'surface' ? v.terrain : d.terrain,
		terrainShown: typeof v.terrainShown === 'boolean' ? v.terrainShown : d.terrainShown,
		ortho: typeof v.ortho === 'boolean' ? v.ortho : d.ortho,
		models: typeof v.models === 'boolean' ? v.models : d.models,
		authoredModels: typeof v.authoredModels === 'boolean' ? v.authoredModels : d.authoredModels,
		osmBuildings: typeof v.osmBuildings === 'boolean' ? v.osmBuildings : d.osmBuildings,
		osmRoads: typeof v.osmRoads === 'boolean' ? v.osmRoads : d.osmRoads,
		osmWalls: typeof v.osmWalls === 'boolean' ? v.osmWalls : d.osmWalls,
		osmWater: typeof v.osmWater === 'boolean' ? v.osmWater : d.osmWater,
		atlas: v.atlas === null || typeof v.atlas === 'string' ? followChannels(v.atlas, channels) : d.atlas,
		atlasMiB: (WORLD_POINT_BUDGETS as readonly unknown[]).includes(v.atlasMiB) ? (v.atlasMiB as number) : d.atlasMiB,
		atlasHeldMiB: (WORLD_POINT_BUDGETS as readonly unknown[]).includes(v.atlasHeldMiB) ? (v.atlasHeldMiB as number) : d.atlasHeldMiB,
		atlasSizing: readPointSizing(v.atlasSizing),
		cameras: typeof v.cameras === 'boolean' ? v.cameras : d.cameras,
		names: typeof v.names === 'boolean' ? v.names : d.names,
		namesReach: (NAMES_REACH as readonly unknown[]).includes(v.namesReach) ? (v.namesReach as NamesReach) : d.namesReach,
		readout: typeof v.readout === 'boolean' ? v.readout : d.readout,
		compass: typeof v.compass === 'boolean' ? v.compass : d.compass,
		quality: readQuality(v.quality)
	};
}

/** the layers chosen to be drawn, short (a perf report's: a frame's cost depends on them) */
export function layersSaid(l: SceneLayers): string {
	const on: [boolean, string][] = [
		[l.terrainShown, l.terrain], [l.terrainShown && l.ortho, 'ortho'], [l.models, 'models'],
		[l.authoredModels, 'authored'], [l.osmBuildings, 'buildings'], [l.osmRoads, 'roads'], [l.osmWalls, 'walls'],
		[l.osmWater, 'water'], [l.atlas !== null, `atlas${l.atlasMiB}`], [l.cameras, 'cameras'], [l.names, l.namesReach === 1 ? 'names' : `names-${l.namesReach}`]
	];
	return on.filter(([drawn]) => drawn).map(([, said]) => said).join('+') || 'none';
}
