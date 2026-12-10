import { describe, expect, it } from 'vitest';
import { defaultLayers, followChannels, groundSources, layersSaid, readLayers } from './sceneLayers';
import { POINT_SIZING, initialPointSizing } from './pointSizing';
import { DEFAULT_WORLD_POINT_MIB, WORLD_POINT_BUDGETS } from './worldPointBudget';
import { initialQuality } from './sceneQuality';

describe('scene layers', () => {
	it('starts on bare ground with every layer and the first atlas channel', () => {
		expect(defaultLayers(['prod', 'beta'])).toEqual({ terrain: 'bare', terrainShown: true, ortho: true, models: true, authoredModels: false,
			osmBuildings: true, osmRoads: true, osmWalls: true, osmWater: true,
			atlas: 'prod', atlasMiB: DEFAULT_WORLD_POINT_MIB, atlasHeldMiB: DEFAULT_WORLD_POINT_MIB, atlasSizing: initialPointSizing(), cameras: false, names: true,
			namesReach: 1, readout: false, compass: true, quality: initialQuality() });
		expect(defaultLayers([]).atlas).toBeNull();
	});

	it('keeps what was chosen', () => {
		const chosen = { terrain: 'surface', terrainShown: false, ortho: false, models: false, authoredModels: true, osmBuildings: true, osmRoads: false,
			osmWalls: false, osmWater: true,
			atlas: 'beta', atlasMiB: 256, atlasHeldMiB: 512, atlasSizing: { nearPx: 1, farPx: 6, kneeM: 250 }, cameras: true, names: false,
			namesReach: 'horizon', readout: true, compass: false, quality: { ...initialQuality(), movingScale: 0.5, solidBuildings: true } };
		expect(readLayers(JSON.stringify(chosen), ['prod', 'beta'])).toEqual(chosen);
		expect(readLayers(JSON.stringify({ ...chosen, atlas: null }), ['prod']).atlas).toBeNull();
	});

	it('falls back field by field: a channel no longer offered, a bad value, a broken or absent record', () => {
		const r = readLayers(JSON.stringify({ terrain: 'dsm', ortho: false, atlas: 'gone' }), ['prod']);
		expect(r).toEqual({ terrain: 'bare', terrainShown: true, ortho: false, models: true, authoredModels: false, osmBuildings: true, osmRoads: true,
			osmWalls: true, osmWater: true,
			atlas: 'prod', atlasMiB: DEFAULT_WORLD_POINT_MIB, atlasHeldMiB: DEFAULT_WORLD_POINT_MIB, atlasSizing: initialPointSizing(), cameras: false, names: true,
			namesReach: 1, readout: false, compass: true, quality: initialQuality() });
		// a sizing read field by field: a value off its range takes its own initial one
		expect(readLayers(JSON.stringify({ atlasSizing: { nearPx: 99, farPx: 8, kneeM: '7' } }), ['prod']).atlasSizing)
			.toEqual({ nearPx: POINT_SIZING.nearPx.initial, farPx: 8, kneeM: POINT_SIZING.kneeM.initial });
		// the one Buildings layer of before (city models, else OSM) is no longer read: each layer on its own default
		expect(readLayers(JSON.stringify({ buildings: false }), ['prod'])).toEqual(defaultLayers(['prod']));
		// the cameras are off unless chosen, and a record from before they joined the layers keeps them off
		expect(readLayers(JSON.stringify({ cameras: 'yes' }), ['prod']).cameras).toBe(false);
		expect(readLayers('{not json', ['prod'])).toEqual(defaultLayers(['prod']));
		expect(readLayers(null, ['prod'])).toEqual(defaultLayers(['prod']));
		expect(readLayers('7', ['prod'])).toEqual(defaultLayers(['prod']));
	});

	it('follows the channels a host offers: none stays none, an offered choice stays, a withdrawn one takes the first', () => {
		expect(followChannels(null, ['pin-full-a'])).toBeNull();
		expect(followChannels('pin-full-b', ['pin-full-a', 'pin-full-b'])).toBe('pin-full-b');
		// a host flicking between two pins offers one at a time
		expect(followChannels('pin-full-a', ['pin-full-b'])).toBe('pin-full-b');
		expect(followChannels('prod', [])).toBeNull();
	});

	it('builds the ground from the photo\'s choice alone: hiding the terrain reads nothing again', () => {
		const urls = { tileUrl: 'https://earth.example/t/1/terrain/bare/{z}/{x}/{y}.q16', orthoUrl: 'https://earth.example/t/2/ortho/{z}/{x}/{y}.jpg' };
		// what it reads is what the scene's ground effect depends on: the photo's choice, never the terrain's visibility
		const read = new Set<string | symbol>();
		const watched = new Proxy({ ...defaultLayers(['prod']), terrainShown: false }, { get: (t, k) => { read.add(k); return Reflect.get(t, k); } });
		expect(groundSources(watched, urls)).toEqual(urls);
		expect([...read]).toEqual(['ortho']);
		expect(groundSources({ ortho: false }, urls)).toEqual({ tileUrl: urls.tileUrl, orthoUrl: undefined });
		expect(groundSources({ ortho: true }, null)).toEqual({ tileUrl: undefined, orthoUrl: undefined });
	});

	it('keeps a budget on offer; none, or one off the list, is the default', () => {
		const chosen = WORLD_POINT_BUDGETS.find(b => b !== DEFAULT_WORLD_POINT_MIB)!;
		expect(readLayers(JSON.stringify({ atlasMiB: chosen }), ['prod']).atlasMiB).toBe(chosen);
		// a record saved before the budget joined the layers: the default, the rest as chosen
		expect(readLayers(JSON.stringify({ terrain: 'surface' }), ['prod'])).toEqual({ ...defaultLayers(['prod']), terrain: 'surface' });
		for (const bad of [100, String(chosen), 2048, 0, null])
			expect(readLayers(JSON.stringify({ atlasMiB: bad }), ['prod']).atlasMiB).toBe(DEFAULT_WORLD_POINT_MIB);
	});

	it('says the layers drawn, short: a hidden terrain draws no photo, and no atlas is no budget', () => {
		const all = { ...defaultLayers(['prod']), terrain: 'surface' as const, terrainShown: true, ortho: true, models: true,
			authoredModels: true, osmBuildings: true, osmRoads: true, osmWalls: true, osmWater: true, atlas: 'prod',
			atlasMiB: 128, cameras: true, names: true };
		expect(layersSaid(all)).toBe('surface+ortho+models+authored+buildings+roads+walls+water+atlas128+cameras+names');
		const none = { ...all, terrainShown: false, models: false, authoredModels: false, osmBuildings: false,
			osmRoads: false, osmWalls: false, osmWater: false, atlas: null, cameras: false, names: false };
		expect(layersSaid(none)).toBe('none');
		expect(layersSaid({ ...none, osmRoads: true, atlas: 'prod' })).toBe('roads+atlas128');
	});
});
