import { expect, test } from 'vitest';
import { readWorldView, worldViewParams, WORLD_VIEW_DEFAULTS } from './worldView';

const view = { lat: 50.18311234, lon: 14.66412345, altitude: 312.346, bearing: 271.23456, pitch: -12.34567, fov: 48.12346 };

test('a view link writes the camera at the precisions the app has always written', () => {
	expect(worldViewParams(view)).toEqual({
		lat: '50.18311234', lon: '14.66412345', altitude: '312.35', bearing: '271.2346', pitch: '-12.3457', fov: '48.1235'
	});
});

test('a view link read back is the camera written, to its precision', () => {
	const back = readWorldView(new URLSearchParams(worldViewParams(view)));
	expect(back).toEqual({ lat: 50.18311234, lon: 14.66412345, altitude: 312.35, bearing: 271.2346, pitch: -12.3457, fov: 48.1235 });
});

test('a value missing, empty or not a number is absent; pitch and fov fall back on the usual first view', () => {
	expect(readWorldView(new URLSearchParams(''))).toEqual({ ...WORLD_VIEW_DEFAULTS });
	expect(WORLD_VIEW_DEFAULTS).toEqual({ pitch: -5, fov: 55 });
	const r = readWorldView(new URLSearchParams('lat=&lon=x&altitude=NaN&bearing=Infinity&pitch=&fov=wide'));
	expect(r).toEqual({ ...WORLD_VIEW_DEFAULTS });
});

test('a value outside what it can mean is refused as absent, never clamped', () => {
	const r = readWorldView(new URLSearchParams('lat=91&lon=-181&pitch=-91&fov=0.05&bearing=12'));
	expect(r).toEqual({ ...WORLD_VIEW_DEFAULTS, bearing: 12 });
	const edge = readWorldView(new URLSearchParams('lat=-90&lon=180&pitch=90&fov=120'));
	expect(edge).toEqual({ lat: -90, lon: 180, pitch: 90, fov: 120 });
});

test('a bearing is read as given, any turn of the circle (the scene takes it modulo 360)', () => {
	expect(readWorldView(new URLSearchParams('bearing=-30')).bearing).toBe(-30);
	expect(readWorldView(new URLSearchParams('bearing=725')).bearing).toBe(725);
});

test("the values are only the view's: a host's own values in the same link are its own", () => {
	const params = new URLSearchParams({ activity: '3d', zoom: '17', ...worldViewParams(view) });
	expect(readWorldView(params).lat).toBe(50.18311234);
	expect(Object.keys(worldViewParams(view))).toEqual(['lat', 'lon', 'altitude', 'bearing', 'pitch', 'fov']);
});
