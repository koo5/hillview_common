<script lang="ts">
	/**
	 * The 3D world as an observer standing at a point (ea05): earth's terrain round them, its
	 * orthophoto draped on it, looking along a bearing. The lean core both apps mount; each app's
	 * own panel round it decides where the observer stands and what a turn of the view writes back.
	 *
	 * Position and bearing are props (the app's one location state); a drag turns the view and says
	 * so through `onlook`; the height stick raises the eye, the wheel or pinch zooms, and two-finger drags travel along
	 * the ground in the look direction. Nothing is drawn but on a change: a
	 * moved view, a loaded tile, a resize.
	 *
	 * What is drawn is the viewer's choice (ea07, sceneLayers.ts): bare or surface ground, the orthophoto, IPR's
	 * city models, OpenStreetMap's buildings, roads and water, an atlas version or none, place names, chosen in WorldSceneControls and kept per viewer under
	 * `layersKey`. Every layer asks through one WorldRequests, which the loading overlay (WorldRequestPanel) reads.
	 *
	 * NAMES are the workbench's (labelPool.ts round the camera, worldNames.ts to draw them), from the channel's names
	 * release. While they are shown the frame is drawn through a DepthTarget, so what the scene puts in front of a
	 * name hides it, as in the workbench; a verdict that comes back later repaints the names alone.
	 *
	 * FLIGHT (ea07, flight.ts): with the scene focused, a fly key frees the camera from the app's location and flies it
	 * as the workbench's viewer does. While it flies, its ground point and heading are written back (`onmove`,
	 * `onlook`), so the app's map follows; the app's location coming back as that same point is flight's own echo. A
	 * move the scene did not make -- the map dragged -- lands it over the new point at the height it was flying over
	 * the ground there, which becomes the eye height; a move to a point meant to be seen from the eye height (`landAtEye`:
	 * a photo chosen) lands it there at the eye height it had before flight, as Esc or the Land button land it where it is.
	 */
	import { onDestroy, onMount, untrack } from 'svelte';
	import type * as THREE_NS from 'three';
	import { Frame, rigid, type Vec3 } from './geodesy';
	import { headingOf, headingTicks, localAxes, paintTape } from './compass';
	import { FLY_SPEED_PREF, Flight, FlyKeys, LOOK_RAD_PER_PX, boundedFlySpeed, earthUpThrust, flySpeedLabel, keyBelongsToControl, lookScale,
		pathOffsetM, savedFlySpeed, scaledFov, zoomedFov, ZOOM_PLUS_MINUS } from './flight';
	import { groundDrag, touchMetresPerPixel, touchPair, TouchTravel, wheelFov, type Point, type TouchPair } from './sceneGestures';
	import type { WorldView } from './worldView';
	import { credits as earthCredits, layerUrls, loadEarth, type Credit, type Earth } from './earth';
	import { SOURCE_NAMES, TerrainTiles, horizonM, zoomOf } from './terrainTiles';
	import { DepthTarget, createWorldRenderer, rendererName, type DepthMode } from './renderer';
	import { antialiased, effectiveDrawMiB, effectiveQuality, namesCheckDue, qualitySaid, terrainTilesOf } from './sceneQuality';
	import { LabelPool, NAMES_POOL_M, NAMES_RADIUS_LIMIT_M } from './labelPool';
	import { WorldNames } from './worldNames';
	import { ViewGate, cameraView } from './view';
	import { AtlasCloud, atlasCredits, loadAtlases, loadTowns, type AtlasVersion } from './atlasCloud';
	import type { CityModelTiles } from './cityModelTiles';
	import type { AuthoredModels } from './authoredModels';
	import { modelLights } from './modelLights';
	import type { FootprintTiles, OsmKinds } from './footprintTiles';
	import type { MvtWorker } from './mvtWorker';
	import type { AtlasCameras, AtlasCamerasTown } from './atlasCameras';
	import { WorldRequests } from './worldRequests';
	import { layerProgress, type LoadProgress } from './loadProgress';
	import { followChannels, layersSaid, readLayers, type NamesReach, type SceneLayers } from './sceneLayers';
	import { BurstMeter, IDLE_MS, isSoftwareRenderer, perfLine, type ScenePerf } from './framePerf';
	import { BENCH_MOVES, BENCH_SETS, BENCH_SETTLE_MS, BENCH_MOVE_SETTLE_MS, BENCH_TURN_DEG, BENCH_ZOOM_IN, BENCH_FAR, BENCH_START, BENCH_FAR_FOV_DEG, BENCH_FAR_SETTLE_MS, BENCH_FOV_DEG, BENCH_EYE_M, BENCH_PITCH_DEG, benchSummary, benchTag, type BenchHost, type BenchMove,
		type BenchResult } from './sceneBench';
	import { atlasStats, statsReporter, type SceneStats } from './sceneStats';
	import WorldRequestPanel from './WorldRequestPanel.svelte';
	import WorldSceneControls from './WorldSceneControls.svelte';

	type Props = {
		/** start the scene again (WorldScene keys it): for a choice fixed for a WebGL context's life */
		onrestart: () => void;
		/** the earth service's base URL */
		earthUrl: string;
		channel?: string;
		lat: number;
		lon: number;
		/** degrees clockwise from north */
		bearing: number;
		/** degrees above the horizon */
		pitch?: number;
		/** the eye above the ground, metres */
		eyeM?: number;
		/** Initial absolute altitude from a shared view, kept while terrain loads; a move or height gesture releases it. */
		initialAltitude?: number;
		fovY?: number;
		/** The rendered camera, for the host's URL state. */
		onview?: (view: WorldView) => void;
		/** Host-provided sharing, offered in the layers menu. */
		onshare?: (view: WorldView) => Promise<string | void>;
		/** a drag turned the view: the bearing and pitch now shown */
		onlook?: (look: { bearing: number; pitch: number }) => void;
		/** the app's location is a point to be seen from the eye height (a photo's position): a move there lands flight at
		 * the eye height, not at the height it was flying over the ground, and is never taken for flight's own echo
		 * however near its path (flight reports no such point) */
		landAtEye?: boolean;
		oneye?: (eyeM: number) => void;
		/** flight moved the observer: the ground point under it now (the app's location follows) */
		onmove?: (at: { lat: number; lon: number }) => void;
		/** how coarsely the app's location comes back after an `onmove` (a map rounds its centre to its pixels), metres:
		 * a location that close to one of flight's own reports is its echo, not a move */
		locationPrecisionM?: number;
		/** a published atlas (atlas.hillview.cz): a channel's world snapshot is drawn as points */
		atlasUrl?: string;
		/** the atlas channels a viewer may choose between, the default first. A host may change them: a choice no longer
		 * offered takes the first (followChannels), so a host offering one channel chooses it */
		atlasChannels?: string[];
		/** what is drawn and what it costs, each time it changes (SceneStats) */
		onstats?: (stats: SceneStats) => void;
		/** how the scene kept up while it moved: once per burst of moving frames, after the view rests (framePerf) */
		onperf?: (perf: ScenePerf) => void;
		/** a perf test starts: the host sets its own part of the page to the run's (photo sources off, its map
		 * plain), and hands back what puts it back after the run */
		onbenchstart?: () => (() => void) | void;
		/** each set of a perf test: the page's part of it (BenchHost: the map hidden or not) */
		onbenchset?: (host: BenchHost) => void;
		/** the view started moving (true), or has rested IDLE_MS (false): a host can hold its own work on the
		 * observer's place (a map's markers) until it rests */
		onmoving?: (moving: boolean) => void;
		/** the host's immutable authored model release */
		authoredModels?: { manifestUrl: string } | null;
		/** where this viewer's layer choices are kept */
		layersKey?: string;
		testid?: string;
	};
	let {
		earthUrl, channel = 'prod', lat, lon, bearing, pitch = -5, eyeM = 2, initialAltitude, fovY = 55, landAtEye = false,
		onview, onshare,
		onlook, oneye, onmove, locationPrecisionM = 1, atlasUrl, atlasChannels = ['prod'], onstats, onperf, onmoving, onbenchstart, onbenchset, onrestart, authoredModels,
		layersKey = 'world.scene.layers', testid = 'world-scene'
	}: Props = $props();

	/** a frame is good for this far from its origin; past it the scene is laid out again */
	const REFRAME_M = 20_000;
	const MIN_EYE_M = 1.5, MAX_EYE_M = 20_000;
	let sharedAltitude = untrack(() => initialAltitude ?? null);

	function saved(key: string): string | null {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	}
	function keep(key: string, value: string) {
		try {
			localStorage.setItem(key, value);
		} catch {
			/* preferences unavailable: the choice lasts this visit */
		}
	}
	let layers = $state<SceneLayers>(untrack(() => readLayers(saved(layersKey), atlasChannels)));
	// a perf test's sets are its own: the viewer's choices are kept only outside one, and come back after it
	$effect(() => {
		const said = JSON.stringify(layers);
		if (!benchRunning) keep(layersKey, said);
	});
	// the host's channels changed (the workbench's pins): the choice follows them, and their labels are read again
	let channelsOffered = untrack(() => atlasChannels.join('\n'));
	$effect(() => {
		const offered = atlasChannels.join('\n');
		if (offered === channelsOffered) return;
		channelsOffered = offered;
		untrack(() => {
			const atlas = followChannels(layers.atlas, atlasChannels);
			if (atlas !== layers.atlas) layers.atlas = atlas;
			if (atlasUrl) void labelAtlasVersions(atlasUrl);
		});
	});
	const reportStats = statsReporter((s) => onstats?.(s));

	let host: HTMLDivElement;
	let error = $state<string | null>(null);
	let earth = $state.raw<Earth | null>(null);
	/** earth not answering: the scene runs without its layers (the operator, 11-02: earth down must not stop flight)
	 * and asks again every EARTH_RETRY_MS */
	let earthError = $state<string | null>(null);
	const EARTH_RETRY_MS = 30_000;
	let earthRetry: ReturnType<typeof setTimeout> | 0 = 0;
	const urls = $derived(earth ? layerUrls(earth.base, earth.releases, layers.terrain) : null);
	/** the orthophoto drawn and credited: only on the terrain shown (it stays loaded while hidden) */
	const orthoShown = $derived(layers.ortho && layers.terrainShown && !!urls?.orthoUrl);
	const modelsShown = $derived(layers.models && !!urls?.modelsUrl);
	const authoredManifestUrl = $derived(layers.authoredModels ? authoredModels?.manifestUrl : undefined);
	/** OpenStreetMap's layers from earth's vector tiles, each the viewer's own toggle: wherever they are, city models or
	 * not, on whichever terrain is drawn (the operator, 2026-11-21: "let users toggle the layers") */
	const osmKinds = $derived<OsmKinds>({ buildings: layers.osmBuildings, roads: layers.osmRoads, walls: layers.osmWalls,
		water: layers.osmWater });
	const osmShown = $derived(!!urls?.osmUrl && (layers.osmBuildings || layers.osmRoads || layers.osmWalls || layers.osmWater));
	const namesShown = $derived(layers.names && !!urls?.namesUrl);
	/** the atlas versions drawn, one per town: their licences and credits join the line */
	let atlasVersions = $state.raw<AtlasVersion[]>([]);
	/** the open towns' cameras.json and frames (the cameras layer) */
	let atlasTowns = $state.raw<AtlasCamerasTown[]>([]);
	let authoredCredit = $state.raw<Credit | undefined>();
	let authoredError = $state<string | null>(null);
	let authoredDrawn = $state('');
	let authoredOpening = false;
	/** the credit line names exactly the sources of what is drawn */
	const credits = $derived.by((): Credit[] => {
		const c = earth ? earthCredits(earth.sources, { orthoYear: orthoShown ? earth.orthoYear : null, models: modelsShown,
			names: namesShown, osm: osmShown }) : [];
		if (authoredCredit) c.push(authoredCredit);
		return atlasVersions.length ? atlasCredits(c, atlasVersions) : c;
	});
	/** the atlas versions offered, labelled by their pointers; a channel whose pointer cannot be read is not offered */
	let atlasOptions = $state<{ channel: string; label: string }[]>([]);
	/** the credit line: shown first on every scene (it carries ODbL attribution, which OSM's guidelines let fold only
	 * once it was shown). A narrow scene folds it behind its button on the first touch of the scene or after 5 s;
	 * the viewer's own toggle wins from then on. */
	let width = $state(0);
	let creditsToggled = $state<boolean | null>(null);
	let autoFolded = $state(false);
	let foldTimer: ReturnType<typeof setTimeout> | 0 = 0;
	const creditsOpen = $derived(creditsToggled ?? (width > 640 || !autoFolded));
	let loading = $state(true);

	let three: typeof THREE_NS | null = null;
	let renderer: THREE_NS.WebGLRenderer | null = null;
	let scene: THREE_NS.Scene | null = null;
	let camera: THREE_NS.PerspectiveCamera | null = null;
	let terrain: TerrainTiles | null = null;
	let buildings: CityModelTiles | null = null;
	let authored: AuthoredModels | null = null;
	let footprints: FootprintTiles | null = null;
	let labelPool: LabelPool | null = null;
	let worldNames: WorldNames | null = null;
	let depthTarget: DepthTarget | null = null;
	let namesCanvas = $state<HTMLCanvasElement>();
	/** the heading tape (compass.ts), its credit line to stand above, and what it last said (bearing, pitch, hfov) */
	let compassCanvas = $state<HTMLCanvasElement>();
	let creditsEl = $state<HTMLDivElement>();
	let headingAttr = $state('');
	let compassKey = '';
	/** placed/seen/considered names, as the workbench's data-names says them */
	let namesAttr = $state('');
	let namesRepaint = 0;
	/** when the view or what it draws last changed, and the gate's last answer: what `settled` is judged on */
	let lastChange = 0;
	let lastAsk = '';
	/** the scene's frame: every earth layer is laid in it, and laid again when the observer outruns it */
	let frame = $state.raw<Frame | null>(null);
	/** the ground under the observer: the terrain's, else the last it gave; with neither (earth unreachable from the
	 * start) the atlas's points there (AtlasCloud.groundAt), so the observer stands among them, not under them */
	let ground: number | null = null;
	let depthMode = $state<DepthMode | null>(null);
	/** the terrain's tiles: ready/wanted, and whether none is still loading (what a test waits for) */
	let tiles = $state('');
	let settled = $state(false);
	/** the channel's towns in one cloud and one budget, each town placed from its own origin (its version's frame) */
	let atlas: AtlasCloud | null = null;
	/** the towns whose version could not be read: said on the page while the others draw */
	let atlasFailed: string | null = null;
	/** the atlas's resident points and pending blocks over its towns; a failure, said on the page */
	let atlasState = $state('');
	let atlasError = $state<string | null>(null);
	const sceneError = $derived([error, earthError, atlasError, authoredError].filter(Boolean).join(' · '));
	/** the atlas's own start, after the scene is up: 'opening' while its hierarchy is read */
	let atlasOpened: 'none' | 'opening' | 'open' = 'none';
	const requests = new WorldRequests();
	/** each layer's loaded of wanted, while anything is pending: the overlay's summary (loadProgress.layerProgress) */
	let progress = $state<LoadProgress | null>(null);
	const unprogress = requests.subscribe(() => { progress = layerProgress(requests.snapshot()); });
	const gate = new ViewGate();
	let scratch: THREE_NS.Vector3 | null = null;
	let raf = 0;
	let retry: ReturnType<typeof setTimeout> | 0 = 0;
	/** the moving frames' meter (framePerf); the last burst, for the readout */
	let meter: BurstMeter | null = null;
	let perf = $state.raw<ScenePerf | null>(null);
	/** pending while the view moves: it rests once this fires (IDLE_MS after the last moving frame) */
	let restTimer: ReturnType<typeof setTimeout> | 0 = 0;
	let longTasks: PerformanceObserver | null = null;
	/** the camera as last drawn: a frame that moves it is a moving frame */
	let drawnPose = '';
	/** the names' last check against the scene, the last moving frame (performance.now), and a check waiting for its
	 * interval (sceneQuality.namesCheckDue) */
	let namesCheckedAt = -Infinity, movedAt = -Infinity;
	let namesTimer: ReturnType<typeof setTimeout> | 0 = 0;
	/** the horizon from where the camera is, metres (render's; the names' reach to the horizon reads it) */
	let horizonNowM = 0;
	/** OpenStreetMap's tiles read off the renderer's thread, for the scene's life */
	let mvtWorker: MvtWorker | null = null;
	/** the renderer's own pixel ratio, the full resolution; a moving frame draws at a fraction of it */
	let basePixelRatio = 1;
	/** the frame drawn in software (the browser's renderer name), null where not said; and the canvas's MSAA */
	let software = $state<boolean | null>(null);
	let antialias = true;
	let destroyed = false;
	const abort = new AbortController();

	/** the view direction in a z-up ENU frame */
	function direction(b: number, p: number): Vec3 {
		const br = (b * Math.PI) / 180, pr = (p * Math.PI) / 180;
		return [Math.sin(br) * Math.cos(pr), Math.cos(br) * Math.cos(pr), Math.sin(pr)];
	}

	function ensureFrame() {
		if (!three || !scene) return;
		if (frame) {
			const [e, n] = frame.fromGeodetic(lat, lon, 0);
			if (Math.hypot(e, n) < REFRAME_M) return;
		}
		const next = new Frame(lat, lon, 0);
		if (flying && frame && camera) {
			// the flown camera, carried into the new frame (the frames' axes differ by the earth's curve between them)
			camera.updateMatrix();
			new three.Matrix4().set(...(rigid(frame, next) as Parameters<THREE_NS.Matrix4['set']>)).multiply(camera.matrix)
				.decompose(camera.position, camera.quaternion, camera.scale);
		}
		frame = next;
		atlas?.setScene(frame);
		terrain?.setFrame(next);
		buildings?.setFrame(next);
		authored?.setFrame(next);
		footprints?.setFrame(next);
		atlasCameras?.setScene(next);
		labelPool?.setFrame(next);
	}

	/** what loaded says where the ground is, and so what is in view: choose again */
	function changed() {
		gate.reset();
		draw();
	}

	/** the ground, for this model: laid again when it changes; a re-layout of the frame only moves it (ensureFrame,
	 * setFrame). Neither the photo's choice nor the terrain's visibility is read: each is a switch on the ground standing
	 * (setOrtho, the group's visibility), where laying it again would read every tile again and leave the camera, the
	 * readout and OSM without heights until they are back */
	$effect(() => {
		const up = sceneUp, tileUrl = urls?.tileUrl, orthoUrl = urls?.orthoUrl;
		if (!up || !tileUrl) return;
		untrack(() => {
			terrain?.dispose();
			ground = null;
			terrain = new TerrainTiles(three!, { tileUrl, orthoUrl, orthoExtent: earth?.orthoExtent ?? undefined, frame: frame!, requests, onChange: changed });
			terrain.setOrtho(layers.ortho);
			terrain.group.visible = layers.terrainShown;
			scene!.add(terrain.group);
			changed();
		});
	});

	/** the aerial photo on or off: on the ground standing, its loaded photos kept */
	$effect(() => {
		const on = layers.ortho;
		untrack(() => {
			terrain?.setOrtho(on);
			draw();
		});
	});
	/** the terrain hidden or shown: only its drawing; its heights still carry the camera, the readout and OSM */
	$effect(() => {
		const shown = layers.terrainShown;
		untrack(() => {
			if (!terrain) return;
			terrain.group.visible = shown;
			changed();
		});
	});

	/** IPR's buildings, while they are shown (their module only loads once they are); a re-layout only moves them */
	let buildingsGeneration = 0;
	$effect(() => {
		const up = sceneUp, manifestUrl = modelsShown ? urls?.modelsUrl : undefined;
		const generation = ++buildingsGeneration;
		untrack(() => {
			buildings?.dispose();
			buildings = null;
			draw();
		});
		if (!up || !manifestUrl) return;
		import('./cityModelTiles').then(({ CityModelTiles }) => {
			if (destroyed || generation !== buildingsGeneration || !frame) return;
			buildings = new CityModelTiles({ manifestUrl, frame, requests, onChange: changed, lighting: false });
			scene!.add(buildings.group);
			changed();
		}).catch((e) => { error = `buildings: ${e instanceof Error ? e.message : String(e)}`; });
	});

	$effect(() => {
		const shown = modelsShown || !!authoredManifestUrl;
		if (!sceneUp || !shown || !three || !scene) return;
		const lights = modelLights(three);
		scene.add(lights);
		draw();
		return () => { lights.removeFromParent(); draw(); };
	});

	$effect(() => {
		const manifestUrl = authoredManifestUrl;
		if (!sceneUp || !manifestUrl) return;
		let active = true;
		authoredOpening = true;
		draw();
		void import('./authoredModels').then(({ AuthoredModels }) => {
			if (!active || destroyed || !frame || !scene) return;
			authored = new AuthoredModels({ manifestUrl, frame, requests, onChange: draw });
			scene.add(authored.group);
		}).catch(e => {
			if (active && !destroyed) authoredError = `Authored models: ${e instanceof Error ? e.message : String(e)}`;
		}).finally(() => {
			if (!active || destroyed) return;
			authoredOpening = false;
			draw();
		});
		return () => {
			active = false;
			authoredOpening = false;
			authored?.dispose();
			authored = null;
			authoredError = null;
			authoredCredit = undefined;
			authoredDrawn = '';
			draw();
		};
	});

	/** OpenStreetMap, while any of its layers is shown: earth's vector tiles, standing on the terrain drawn */
	let footprintsGeneration = 0;
	$effect(() => {
		const up = sceneUp, tileUrl = osmShown ? urls?.osmUrl : undefined;
		const generation = ++footprintsGeneration;
		untrack(() => {
			footprints?.dispose();
			footprints = null;
			draw();
		});
		if (!up || !tileUrl) return;
		Promise.all([import('./footprintTiles'), import('./mvtWorker')]).then(([{ FootprintTiles }, { MvtWorker }]) => {
			if (destroyed || generation !== footprintsGeneration || !frame || !three) return;
			mvtWorker ??= new MvtWorker();
			footprints = new FootprintTiles(three, { format: 'mvt', tileUrl, frame, requests, maxTiles: 36, kinds: osmKinds,
				ground: (lat, lon) => terrain?.groundAt(lat, lon) ?? null,
				groundSettled: () => !!terrain && terrain.stats.wanted > 0 && terrain.settled,
				groundAt: (lat, lon) => terrain?.groundAt(lat, lon)?.h ?? null, onChange: changed, decode: mvtWorker.decode });
			footprints.setSolid(layers.quality.solidBuildings);
			scene!.add(footprints.group);
			changed();
		}).catch((e) => { error = `footprints: ${e instanceof Error ? e.message : String(e)}`; });
	});
	/** one of OpenStreetMap's layers toggled while another stays: the tiles read are built again, none fetched again */
	$effect(() => {
		const kinds = osmKinds;
		untrack(() => {
			if (!footprints) return;
			footprints.setKinds(kinds);
			changed();
		});
	});
	/** the compass shown or hidden, or the credit line under it opened or folded: the tape is painted again */
	$effect(() => {
		void [layers.compass, creditsOpen];
		untrack(() => queueMicrotask(drawCompass));
	});
	/** the buildings' walls solid or see-through, as chosen: the tiles standing change at once */
	$effect(() => {
		const solid = layers.quality.solidBuildings;
		untrack(() => {
			footprints?.setSolid(solid);
			draw();
		});
	});
	/** smooth edges chosen anew: they are the canvas's, fixed for its context's life, so the scene starts again with
	 * them (the choices kept first, which the new start reads back). Not in a perf test: its sets keep the context's */
	$effect(() => {
		const want = antialiased(layers.quality.antialias, software);
		untrack(() => {
			if (!renderer || benchRunning || want === antialias) return;
			keep(layersKey, JSON.stringify(layers));
			onrestart();
		});
	});
	/** a frame's cost chosen anew (sceneQuality): the next frame draws by it */
	$effect(() => {
		const q = layers.quality;
		void [q.deviceProfile, q.movingScale, q.stillScale, q.namesCheckMs, q.terrainTiles, q.terrainFalloff, q.terrainCoarserMoving, q.photoDetail];
		untrack(() => draw());
	});

	/** the atlas's point sizing chosen: set on the open cloud, which reads nothing again */
	$effect(() => {
		const { nearPx, farPx, kneeM } = layers.atlasSizing;
		untrack(() => {
			if (!atlas) return;
			atlas.setPointSizing({ nearPx, farPx, kneeM });
			draw();
		});
	});

	/** the atlas's cameras, while they are shown: each open town's cameras.json, under its points' own matrix */
	let atlasCameras: AtlasCameras | null = null;
	let camerasGeneration = 0;
	$effect(() => {
		const up = sceneUp, towns = layers.cameras && layers.atlas !== null ? atlasTowns : [];
		const generation = ++camerasGeneration;
		untrack(() => {
			atlasCameras?.dispose();
			atlasCameras = null;
			draw();
		});
		if (!up || !towns.length) return;
		import('./atlasCameras').then(({ AtlasCameras }) => {
			if (destroyed || generation !== camerasGeneration || !frame || !three) return;
			atlasCameras = new AtlasCameras(three, { towns, scene: frame, requests, onChange: changed });
			scene!.add(atlasCameras.object);
			changed();
		}).catch((e) => { error = `cameras: ${e instanceof Error ? e.message : String(e)}`; });
	});

	// ---- flight ----
	const flyKeys = new FlyKeys();
	let flySpeed = $state(savedFlySpeed(saved(FLY_SPEED_PREF)));
	let flight: Flight | null = null;
	let flying = $state(false);
	let flyFrame = 0, flyT = 0;
	/** every ground point flight wrote since take-off (the last MAX_SENT): the app's location coming back as one of them,
	 * within a map pixel, is its own echo -- a map writes its centre back after it moved there, rounded, and late. Late
	 * is any time: it was "the last 3 s" until 2026-11-02, and a map echo slower than that (a slow frame, Leaflet's pan)
	 * read as a move of the user's and landed the flight, the altitude snapping back to the eye height (the operator:
	 * "the viewer altitude resetting kinda randomly"). A move of the user's lands within a pixel of the path never. */
	let sent: { lat: number; lon: number }[] = [];
	let sentT = 0;
	const MAX_SENT = 10_000;
	/** the camera's height over the ground while it flies (the eye height's stand-in for the far plane) */
	let flownEyeM = 0;
	/** the zoom keys (ZOOM_PLUS_MINUS) narrowed or widened the view */
	let zoom = $state<number | null>(null);
	const fov = $derived(zoom ?? fovY);
	const REPORT_MS = 300, MOVED_M = 0.1;

	function takeOff(animate = true) {
		if (!flight || !camera) return;
		// from where the observer stands: a take-off before the frame a landing asked for was drawn found the camera still
		// where flight had left it, and flew on from there -- off over the old point, not up from the new one (a fly key
		// straight after a photo pick; found by the app's world-landing spec, 2026-11-10)
		if (!flying) stand();
		releaseSharedAltitude();
		// the path starts where the app stands: until the map echoes the first report, a bearing echo, a zoom or a pull
		// of the stick finds the app's location still here (RECON-UI)
		if (!flying) sent = [{ lat, lon }];
		flying = true;
		if ((animate || stick) && !flyFrame) flyFrame = requestAnimationFrame(fly);
	}
	function fly(t: number) {
		flyFrame = 0;
		if (!flying || !flight || !camera || destroyed) return;
		// real elapsed time, so a slow device flies as far as a fast one; at most a second, so a tab that was away
		// does not jump the camera on its return
		const dt = flyT ? Math.min(1, (t - flyT) / 1000) : 0;
		flyT = t;
		flight.speed = flySpeed;
		// the stick straight up from the earth under the camera, turned into its axes each frame (earthUpThrust)
		const thrust = stick && frame
			? earthUpThrust(new three!.Vector3(...localAxes(frame, camera.position.toArray() as Vec3).u), camera.quaternion, stick)
			: [0, 0, 0] as [number, number, number];
		const moving = flight.step(camera, dt, { thrust });
		keepAboveGround();
		report(!moving);
		render();
		if (moving) flyFrame = requestAnimationFrame(fly);
		else flyT = 0;
	}
	/** the flown camera stays MIN_EYE_M over the loaded ground: flying into a hill put it under the terrain, which read as
	 * the world jumping (the operator, 11-02). It slides along the ground instead; where no terrain is loaded it flies free.
	 * Over the ground as drawn too (floorAt): over the finest loaded alone, it flew under a coarser tile drawn while that
	 * one loaded, and the ground vanished (ea15) */
	function keepAboveGround() {
		if (!frame || !camera || !terrain) return;
		const [la, lo, h] = frame.toGeodetic(...(camera.position.toArray() as Vec3));
		const g = terrain.floorAt(la, lo);
		if (g !== null && h < g + MIN_EYE_M) camera.position.set(...frame.fromGeodetic(la, lo, g + MIN_EYE_M));
	}
	/** where flight has the observer, written back (at most every REPORT_MS, and once it comes to rest) */
	function report(now: boolean) {
		if (!frame || !camera || (!now && performance.now() - sentT < REPORT_MS)) return;
		const p = camera.position.toArray() as Vec3;
		const [la, lo, h] = frame.toGeodetic(...p);
		const g = terrain?.heightAt(la, lo);
		if (g != null) flownEyeM = Math.max(0, h - g);
		const look = headingOf(camera.getWorldDirection(new three!.Vector3()).toArray() as Vec3, localAxes(frame, p));
		sentT = performance.now();
		// a point only when it moved: a look alone (a drag, a roll) writes no location, which on a phone files a row
		const last = sent.at(-1);
		if (!last || Math.hypot(...pairDelta(frame.fromGeodetic(last.lat, last.lon, 0), frame.fromGeodetic(la, lo, 0))) >= MOVED_M) {
			sent.push({ lat: la, lon: lo });
			if (sent.length > MAX_SENT) sent.splice(0, sent.length - MAX_SENT);
			onmove?.({ lat: la, lon: lo });
		}
		lookSent = look.bearing;
		onlook?.(look);
	}
	const pairDelta = (a: Vec3, b: Vec3): [number, number] => [a[0] - b[0], a[1] - b[1]];
	/** the bearing a flight last reported (null standing): the app's bearing coming back as it is an echo; another is a
	 * turn made elsewhere (the map's arrow, its compass), which turns the flight (turnFlightTo) */
	let lookSent: number | null = null;
	/** how far the app's bearing may differ from the flight's report and still be its echo, degrees */
	const BEARING_ECHO_DEG = 0.5;
	const turnedFrom = (a: number, b: number) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
	/** ONE BEARING, flying or standing (the operator 12-11: "shouldnt it be all one state, to users?"): a turn made
	 * elsewhere turns the flying camera to it about the local vertical, its pitch and roll kept, and it flies on */
	function turnFlightTo(b: number) {
		if (!camera || !frame || !three) return;
		const p = camera.position.toArray() as Vec3;
		const ax = localAxes(frame, p);
		const now = headingOf(camera.getWorldDirection(new three.Vector3()).toArray() as Vec3, ax).bearing;
		const d = ((((b - now) % 360) + 540) % 360) - 180;
		// a bearing grows clockwise seen from above: a turn about the up axis by -d
		camera.quaternion.premultiply(new three.Quaternion().setFromAxisAngle(new three.Vector3(...ax.u), (-d * Math.PI) / 180))
			.normalize();
		lookSent = b;
	}
	/** the flown camera's height over the ground under it now; where none is loaded, the last flight reported */
	function flownOverGround(): number | null {
		if (frame && camera && terrain) {
			const [la, lo, h] = frame.toGeodetic(...(camera.position.toArray() as Vec3));
			const g = terrain.heightAt(la, lo);
			if (g !== null) return h - g;
		}
		return flownEyeM > 0 ? flownEyeM : null;
	}
	/** back to the observer: standing at the eye height over the app's location. `keepHeight` (a move elsewhere, not
	 * a landing asked for) makes the height flown over the ground the eye height first: panning the map from 300 m
	 * dropped the observer to the eye height it had before take-off (the operator, 11-10) */
	/** the last landing and why (the readout says it: a reset of the altitude explains itself) */
	let landed = $state('');
	function land(why: string, keepHeight = false) {
		const over = keepHeight && flying ? flownOverGround() : null;
		const kept = over === null ? null : Math.max(MIN_EYE_M, Math.min(MAX_EYE_M, over));
		if (kept !== null && kept !== eyeM) oneye?.(kept);
		landed = `landed ${new Date().toLocaleTimeString()}: ${why}${kept !== null ? `, kept ${kept.toFixed(1)} m over the ground` : ''}`;
		flying = false;
		flight?.stop();
		if (flyFrame) cancelAnimationFrame(flyFrame);
		flyFrame = flyT = 0;
		sent = [];
		lookSent = null;
		// a pull still held: standing again, it raises the eye (the fly loop had it till now)
		if (stick && !stickFrame) { stickT = 0; stickFrame = requestAnimationFrame(rise); }
		draw();
	}
	/** how far the app's location is from flight's path (its reports since take-off, and the lines between them: see
	 * pathOffsetM), in metres; Infinity with none */
	function offPathM(la: number, lo: number): number {
		return pathOffsetM(sent, la, lo);
	}
	/** within a map pixel of the path: flight's own report coming back, rounded, not a move of the app's */
	const echoTolerance = () => Math.max(1, locationPrecisionM);

	/** the names round the camera, while they are shown; a re-layout of the frame only moves them (ensureFrame: it
	 * made a new, empty pool until 2026-11-15, and every name blinked out for a round of requests; ea15) */
	$effect(() => {
		const up = sceneUp, url = namesShown ? urls?.namesUrl : undefined;
		untrack(() => {
			labelPool?.dispose();
			labelPool = null;
			if (up && url) labelPool = new LabelPool({ url, frame: frame!, requests, onChange: changed });
			draw();
		});
	});

	/** project, probe (with the frame's depth), lay out and paint the names; `depth` null paints the last verdicts */
	/** the names pool's radius for a reach: the bench's 120 km times the factor, or the horizon from here (in steps of
	 * 20 km, so climbing asks again only now and then), never past what earth answers (NAMES_RADIUS_LIMIT_M) */
	function namesPoolRadiusM(reach: NamesReach, horizon: number): number {
		const want = reach === 'horizon' ? Math.max(NAMES_POOL_M, Math.ceil(horizon / 20_000) * 20_000) : NAMES_POOL_M * reach;
		return Math.min(NAMES_RADIUS_LIMIT_M, want);
	}

	function drawNames(depth: THREE_NS.Texture | null) {
		if (!namesCanvas || !camera || !renderer || !three) return;
		const W = host.clientWidth || 1, H = host.clientHeight || 1;
		worldNames ??= new WorldNames(three, {
			// a verdict comes back a frame or more later: the names alone are painted again, nothing else is asked
			onVerdict: () => {
				if (!namesRepaint && !destroyed) namesRepaint = requestAnimationFrame(() => {
					namesRepaint = 0;
					drawNames(null);
					settle();
					// judged on a frame from before the last change (its probe was busy then): one more frame asks again,
					// and the verdict after it is fresh, so this does not loop
					if (labelPool && worldNames && worldNames.judgedAt < lastChange) draw();
				});
			}
		});
		if (!labelPool || !depthTarget) {
			worldNames.clear(namesCanvas, W, H);
			namesAttr = '';
			return;
		}
		labelPool.setRadius(namesPoolRadiusM(layers.namesReach, horizonNowM));
		labelPool.update(camera.position.toArray() as Vec3);
		const t = terrain;
		const list = labelPool.named(t ? (la, lo) => t.heightAt(la, lo) : null, t?.version ?? -1, [0, 0, 0]);
		const r = worldNames.draw(namesCanvas, W, H, { renderer, camera, list, depth, depthHeight: depthTarget.target.height,
			reversed: depthMode === 'reversed', relief: null, zoom: zoomOf(cameraView(camera, scratch!, H)),
			reach: layers.namesReach === 'horizon' ? Infinity : layers.namesReach });
		if (r) namesAttr = `${r.placed}/${r.seen}/${r.items}${labelPool.stats.loading ? ' loading' : ''}`;
	}

	/** what the observer stands on, and whence (the readout's) */
	let standOn = 0;
	let groundFrom = '';
	let readout = $state('');
	/** the city models' drawn, loading and capped counts (data-buildings, for checks) */
	let buildingsAttr = $state('');
	/** the footprint tiles standing / wanted (data-footprints, for checks) */
	let footprintsAttr = $state('');
	/** the atlas's cameras drawn, in how many towns (data-atlas-cameras, for checks) */
	let camerasAttr = $state('');
	/** Leave a shared absolute altitude at its current clearance, so a height gesture or flight starts there. */
	function releaseSharedAltitude() {
		if (sharedAltitude === null) return;
		const eye = Math.max(MIN_EYE_M, Math.min(MAX_EYE_M, sharedAltitude - standOn));
		sharedAltitude = null;
		oneye?.(eye);
	}

	function currentView(): WorldView | null {
		if (!frame || !camera || !three) return null;
		const p = camera.position.toArray() as Vec3;
		const [la, lo, altitude] = frame.toGeodetic(...p);
		const look = headingOf(camera.getWorldDirection(new three.Vector3()).toArray() as Vec3, localAxes(frame, p));
		return { lat: la, lon: lo, altitude, ...look, fov };
	}

	async function shareView() {
		const view = currentView();
		if (!view) throw new Error('The 3D view is still loading');
		return onshare?.(view);
	}
	/** the height readout (layers.readout): the camera, the ground under it and where it came from; heights are
	 * ellipsoidal, as earth serves them (sea level here is ~44 m) */
	function readoutOf(cam: Vec3): string {
		const [la, lo, h] = frame!.toGeodetic(...cam);
		if (!flying) return `camera ${h.toFixed(1)} m = ground ${standOn.toFixed(1)} m (${groundFrom}) + eye ${(h - standOn).toFixed(1)} m`;
		const g = terrain?.groundAt(la, lo);
		return g ? `flying: camera ${h.toFixed(1)} m, ${(h - g.h).toFixed(1)} m over ground ${g.h.toFixed(1)} m (terrain z${g.z}, ${g.src === null ? 'source ?' : SOURCE_NAMES[g.src] ?? `source ${g.src}`})`
			: `flying: camera ${h.toFixed(1)} m, no ground under it loaded`;
	}

	/** the observer standing: the camera at the eye height over the app's location, along its bearing and pitch */
	function stand() {
		if (!camera || !frame) return;
		const g = terrain?.groundAt(lat, lon);
		if (g) { ground = g.h; groundFrom = `terrain z${g.z}, ${g.src === null ? 'source ?' : SOURCE_NAMES[g.src] ?? `source ${g.src}`}`; }
		else if (ground !== null && !groundFrom.startsWith('last')) groundFrom = `last known (${groundFrom})`;
		const fromAtlas = ground === null ? atlas?.groundAt(lat, lon) ?? null : null;
		standOn = ground ?? fromAtlas ?? 0;
		if (ground === null) groundFrom = fromAtlas !== null ? 'the atlas points' : 'unknown: 0 m (no terrain, no atlas here)';
		const over = sharedAltitude === null ? standOn + eyeM
			: Math.max(sharedAltitude, ground !== null || fromAtlas !== null ? standOn + MIN_EYE_M : -Infinity);
		// never under the ground as drawn: a coarser tile stands in, higher, while the one under the observer loads (ea15)
		const height = Math.max(over, (terrain?.floorAt(lat, lon) ?? -Infinity) + MIN_EYE_M);
		const at = frame.fromGeodetic(lat, lon, height);
		const d = direction(bearing, pitch);
		camera.position.set(...at);
		camera.up.set(0, 0, 1);
		camera.lookAt(at[0] + d[0], at[1] + d[1], at[2] + d[2]);
	}

	function render() {
		raf = 0;
		if (!renderer || !scene || !camera || !frame) return;
		const t0 = performance.now();
		renderer.info.reset();
		if (!flying) stand();
		const view = currentView();
		if (view) onview?.(view);
		const cam = camera.position.toArray() as Vec3;
		if (layers.readout) readout = readoutOf(cam);
		camera.fov = fov;
		camera.near = depthMode === 'reversed' ? 0.05 : 0.5;
		horizonNowM = horizonM(flying ? flownEyeM : Math.max(eyeM, (view?.altitude ?? standOn) - standOn));
		camera.far = Math.max(5_000, horizonNowM * 1.5 + 50_000);
		camera.updateProjectionMatrix();
		// the view moves while its camera changes and until it has rested IDLE_MS; the frame after that is drawn in full
		const pose = [...cam, ...camera.quaternion.toArray(), camera.fov].join();
		const moved = drawnPose !== '' && pose !== drawnPose;
		const moving = moved || restTimer !== 0;
		// as chosen; under auto, the software level on a box drawing in software (sceneQuality.SOFTWARE)
		const q = effectiveQuality(layers.quality, software);
		const ratio = basePixelRatio * (moving ? q.movingScale : q.stillScale);
		if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
		if (moved) movedAt = t0;
		const detailChanged = terrain?.setDetail(terrainTilesOf(q, moving), q.terrainFalloff, q.photoDetail) ?? false;
		const v = cameraView(camera, scratch!, host.clientHeight || 800);
		const ask = gate.state(cam, v, performance.now(), detailChanged);
		if (ask === 'due') {
			lastChange = performance.now();
			terrain?.update(cam, v);
			buildings?.update(cam, v);
			footprints?.update(cam, v);
			// planned for the full resolution, so a moving frame's lower one does not plan the points again
			atlas?.update(camera, Math.floor((host.clientHeight || 800) * basePixelRatio), depthMode === 'reversed');
		}
		// drawn only on change: a view the gate held back is asked for once its interval is up
		else if (ask === 'soon' && !retry) retry = setTimeout(() => { retry = 0; draw(); }, gate.interval);
		// the atlas's waiting blocks join this frame, up to its upload cap (ea14 A-1); more ask for the next frame
		atlas?.beforeRender();
		if (labelPool && namesCheckDue(q, t0, namesCheckedAt, moving, movedAt)) {
			// drawn where its depth can be read, so the names can be judged against it
			const size = renderer.getDrawingBufferSize(new three!.Vector2());
			depthTarget ??= new DepthTarget(three!, size.x, size.y, depthMode ?? 'standard', antialias);
			depthTarget.setSize(size.x, size.y);
			depthTarget.render(renderer, scene, camera);
			drawNames(depthTarget.target.depthTexture);
			namesCheckedAt = t0;
		} else {
			renderer.render(scene, camera);
			// no names, no target: half-float with 4 samples is ~37 MB of a phone's GPU (RECON-UI). Between checks the
			// names keep it, and their last verdicts
			if (!labelPool) {
				depthTarget?.dispose();
				depthTarget = null;
			}
			if (labelPool || namesAttr || worldNames) drawNames(null);
			// a check held back by the interval comes once it is up, even if nothing else draws a frame by then
			if (labelPool && !namesTimer) namesTimer = setTimeout(() => { namesTimer = 0; draw(); },
				Math.max(0, q.namesCheckMs - (t0 - namesCheckedAt)));
		}
		const st = terrain?.stats;
		tiles = st ? `${st.ready}/${st.wanted}${st.failed ? ` failed ${st.failed}` : ''}` : '';
		if (buildings) {
			const b = buildings.stats;
			buildingsAttr = `${b.drawn} drawn, ${b.loading} loading, ${b.capped} capped`;
		} else buildingsAttr = '';
		if (authored) {
			const stats = authored.stats;
			authoredDrawn = stats.drawn.join(',');
			authoredError = stats.errors.length ? stats.errors.join(' · ') : null;
			authoredCredit = authored.credit;
		}
		if (footprints) {
			const f = footprints.stats;
			footprintsAttr = `${f.ready}/${f.wanted}${f.failed ? ` failed ${f.failed}` : ''}${f.ungrounded ? ` no ground ${f.ungrounded}` : ''}`;
		} else footprintsAttr = '';
		const cams = atlasCameras?.stats;
		camerasAttr = cams ? `${cams.cameras} in ${cams.towns} towns${cams.loading ? ', loading' : ''}` : '';
		if (atlas) {
			const a = atlas.summary;
			atlasState = `${a.points} points${a.limited ? ' (budget full)' : ''}${atlas.idle ? '' : ', loading'}`;
			const errors = [atlasFailed, atlas.error, ...(cams?.errors ?? [])].filter((e): e is string => e !== null);
			atlasError = errors.length ? `atlas: ${errors.join('; ')}` : null;
		}
		lastAsk = ask;
		settle();
		reportStats({ settled, atlas: atlasStats(layers.atlas, effectiveDrawMiB(layers.atlasMiB, layers.quality, software), atlas, atlasVersions, atlasError) });
		if (moved) {
			if (!restTimer) onmoving?.(true);
			const r = renderer.info.render;
			meter?.frame(t0, performance.now(), { calls: r.calls, triangles: r.triangles, points: r.points });
			if (restTimer) clearTimeout(restTimer);
			restTimer = setTimeout(rest, IDLE_MS);
		}
		drawnPose = pose;
		drawCompass();
	}

	/** THE HEADING TAPE, as the workbench's viewer paints it (hc compass.ts; the operator 12-10: "i need the compass bar
	 * that workbench has"): the bearing under each column of the picture, true north at the camera, above the credit
	 * line. Painted only when the view, its size or the line under it changed */
	function drawCompass() {
		const cv = compassCanvas;
		if (!cv || !camera || !frame || !three) return;
		const W = host.clientWidth || 1, H = host.clientHeight || 1, dpr = window.devicePixelRatio || 1;
		const lift = creditsEl ? Math.max(0, Math.round(host.getBoundingClientRect().bottom - creditsEl.getBoundingClientRect().top)) : 0;
		const key = `${layers.compass}|${lift}|${W}x${H}|${camera.fov}|${camera.zoom}|` +
			camera.matrixWorld.elements.map((v) => v.toFixed(6)).join(',');
		if (key === compassKey) return;
		compassKey = key;
		if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
			cv.width = Math.round(W * dpr);
			cv.height = Math.round(H * dpr);
		}
		const ctx = cv.getContext('2d');
		if (!ctx) return;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, W, H);
		if (!layers.compass) {
			headingAttr = '';
			return;
		}
		const ax = localAxes(frame, camera.position.toArray() as Vec3);
		const v = new three.Vector3();
		const xs: number[] = [], bs: number[] = [];
		for (let x = 0; x <= W; x += 6) {
			v.set((2 * x) / W - 1, 0, 0.5).unproject(camera).sub(camera.position);
			xs.push(x);
			bs.push(headingOf([v.x, v.y, v.z], ax).bearing);
		}
		const d = camera.getWorldDirection(v);
		const c = headingOf([d.x, d.y, d.z], ax);
		const fovY = (2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) / (camera.zoom || 1)) * 180) / Math.PI;
		const hfov = (2 * Math.atan(Math.tan((fovY * Math.PI) / 360) * camera.aspect) * 180) / Math.PI;
		paintTape(ctx, W, H, headingTicks(xs, bs), { bearing: c.bearing, pitch: c.pitch, hfov }, 1, lift);
		headingAttr = `${c.bearing.toFixed(2)},${c.pitch.toFixed(2)},${hfov.toFixed(3)}`;
	}

	// ---- the perf test (sceneBench.ts) ----
	/** the run under way or its summary; the tag its reports carry; who waits for the next burst; a stop asked for */
	let bench = $state<{ run: string; step: string; i: number; n: number; results: BenchResult[]; done: boolean } | null>(null);
	let benchRunning = false;
	let benchNow: string | null = null;
	let benchWaiter: ((perf: ScenePerf | null) => void) | null = null;
	let benchCancel = false;
	/** when the far move narrowed the view: its settle is timed from then */
	let farZoomedAt = 0;
	const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
	const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

	/** the next burst's report, or null if none comes within `ms` */
	function nextBurst(ms: number): Promise<ScenePerf | null> {
		return new Promise((resolve) => {
			const done = (perf: ScenePerf | null) => {
				if (benchWaiter !== done) return;
				benchWaiter = null;
				clearTimeout(timer);
				resolve(perf);
			};
			const timer = setTimeout(() => done(null), ms);
			benchWaiter = done;
		});
	}

	/** settled as of now: the last verdict is set aside and a frame asked for, whose render judges again (settle), so a
	 * change just made (a set's layers, a move back) is waited for, not the verdict from before it */
	async function settledOrLate(ms: number) {
		const t0 = performance.now();
		settled = false;
		draw();
		await nextFrame();
		while (!settled && performance.now() - t0 < ms && !benchCancel) await pause(250);
	}

	/** one of BENCH_MOVES: a drag turn (through the host's onlook, as a hand turns the view), a flight forward or up */
	async function makeMove(move: BenchMove, from: { bearing: number; pitch: number }) {
		if (move.name === 'turn') {
			if (!onlook) return;
			const t0 = performance.now();
			for (let k = 1; performance.now() - t0 < move.ms && !benchCancel; k++) {
				onlook({ bearing: (from.bearing + k * BENCH_TURN_DEG) % 360, pitch: from.pitch });
				await nextFrame();
			}
			return;
		}
		if (move.name === 'far') {
			// face the summit (its bearing and pitch from here, the earth's curve in the frame), then narrow the view to the
			// least, a frame apart; the settle is waited for by the run
			if (!camera || !frame || !three) return;
			const p = camera.position.toArray() as Vec3;
			const t = frame.fromGeodetic(BENCH_FAR.lat, BENCH_FAR.lon, BENCH_FAR.h);
			const look = headingOf([t[0] - p[0], t[1] - p[1], t[2] - p[2]], localAxes(frame, p));
			onlook?.({ bearing: look.bearing, pitch: look.pitch });
			await nextFrame();
			await nextFrame();
			zoom = BENCH_FAR_FOV_DEG;
			farZoomedAt = performance.now();
			await pause(move.ms);
			return;
		}
		if (move.name === 'zoom') {
			// in to BENCH_ZOOM_IN and back out, a step a frame: the terrain and the names follow the apparent distance
			const t0 = performance.now();
			for (let t = 0; t < move.ms && !benchCancel; t = performance.now() - t0) {
				const k = 1 + (BENCH_ZOOM_IN - 1) * Math.sin((Math.PI * t) / move.ms);
				zoom = BENCH_FOV_DEG / k;
				await nextFrame();
			}
			zoom = BENCH_FOV_DEG;
			return;
		}
		const key = move.name === 'fly' ? 'KeyW' : 'KeyR';
		flyKeys.press(key);
		takeOff();
		await pause(move.ms);
		flyKeys.release(key);
	}

	/** back where the run started, looking the same way, at the same eye height */
	async function backToStart(start: { lat: number; lon: number; bearing: number; pitch: number; eyeM: number }) {
		if (flying) land('perf test');
		onmove?.({ lat: start.lat, lon: start.lon });
		onlook?.({ bearing: start.bearing, pitch: start.pitch });
		oneye?.(start.eyeM);
		zoom = BENCH_FOV_DEG;
		await pause(IDLE_MS * 3);
	}

	/** the perf test: every set of BENCH_SETS, each move of BENCH_MOVES from where it started, its bursts reported
	 * (ScenePerf.bench) and summed up in the overlay; the viewer's own choices back at the end */
	async function runBench() {
		if (benchRunning) return;
		benchRunning = true;
		benchCancel = false;
		const ownLayers = JSON.parse(JSON.stringify(layers)) as SceneLayers;
		// at the test's own place and bearing (BENCH_START), in the standard pose: standing, BENCH_EYE_M up,
		// BENCH_PITCH_DEG down, at the reference field of view; the viewer's own place and view come back after
		const own = { lat, lon, bearing, pitch, eyeM };
		const start = { lat: BENCH_START.lat, lon: BENCH_START.lon, bearing: BENCH_START.bearing, pitch: BENCH_PITCH_DEG,
			eyeM: BENCH_EYE_M };
		const ownZoom = zoom;
		zoom = BENCH_FOV_DEG;
		const restoreHost = onbenchstart?.();
		await backToStart(start);
		const run = Date.now().toString(36);
		const results: BenchResult[] = [];
		bench = { run, step: 'starting', i: 0, n: BENCH_SETS.length * BENCH_MOVES.length, results, done: false };
		try {
			for (const set of BENCH_SETS) {
				if (benchCancel) break;
				const l = JSON.parse(JSON.stringify(ownLayers)) as SceneLayers;
				set.apply(l);
				layers = l;
				onbenchset?.(set.host ?? { mapHidden: false });
				bench = { ...bench!, step: `${set.name}: settling` };
				await settledOrLate(BENCH_SETTLE_MS);
				for (const move of BENCH_MOVES) {
					if (benchCancel) break;
					bench = { ...bench!, i: bench!.i + 1, step: `${set.name}: ${move.name}` };
					await settledOrLate(BENCH_MOVE_SETTLE_MS);
					const loading = !settled;
					benchNow = benchTag(run, set.name, move.name, loading);
					const burst = nextBurst(move.ms + 8000);
					await makeMove(move, start);
					const perf = await burst;
					if (move.name === 'far') {
						// the view there drawn in full: how long until the scene settles, reported with the move's burst
						bench = { ...bench!, step: `${set.name}: ${BENCH_FAR.name}, settling` };
						// timed from the zoom, not from the burst's report, which comes up to seconds later
						await settledOrLate(BENCH_FAR_SETTLE_MS);
						const settleMs = settled ? Math.round(performance.now() - farZoomedAt) : null;
						results.push({ set: set.name, move: move.name, loading, perf, settleMs });
						if (perf) onperf?.({ ...perf, bench: benchTag(run, set.name, 'far-settle', loading), settleMs });
					} else results.push({ set: set.name, move: move.name, loading, perf });
					benchNow = null;
					await backToStart(start);
				}
			}
		} finally {
			benchNow = null;
			layers = ownLayers;
			zoom = ownZoom;
			restoreHost?.();
			benchRunning = false;
			await backToStart({ ...start, ...own });
			bench = { ...bench!, results: [...results], done: true, step: benchCancel ? 'stopped' : 'done' };
		}
	}

	/** the view has rested: its burst is reported, and the frame is drawn again in full */
	function rest() {
		// a frame still waiting to be drawn is the view still moving: a slow one (software GL) comes later than IDLE_MS
		if (raf || flyFrame || stickFrame || gestureFrame) {
			restTimer = setTimeout(rest, IDLE_MS);
			return;
		}
		restTimer = 0;
		meter?.end();
		onmoving?.(false);
		draw();
	}

	/** the point cloud in a word, for a perf report (framePerf.ScenePerf.atlas) */
	function atlasSaid(): string | null {
		if (layers.atlas === null) return null;
		if (atlasError) return atlasError;
		const s = atlas?.summary;
		if (!s) return 'closed';
		return `${s.points} pts` + (s.limited ? `, limited ${s.limited}` : '');
	}

	function startMeter(r: THREE_NS.WebGLRenderer) {
		// every pass of a frame counted (names draw it through a target, then copy it): reset at each render()
		r.info.autoReset = false;
		const observed = typeof PerformanceObserver !== 'undefined' &&
			(PerformanceObserver.supportedEntryTypes ?? []).includes('longtask');
		meter = new BurstMeter((burst) => {
			perf = { ...burst, layers: layersSaid(layers), quality: qualitySaid(effectiveQuality(layers.quality, software), antialias),
				dpr: basePixelRatio, viewport: `${window.innerWidth}x${window.innerHeight}`,
				width: Math.floor(host.clientWidth * basePixelRatio),
				height: Math.floor(host.clientHeight * basePixelRatio), software, bench: benchNow, settleMs: null, atlas: atlasSaid(),
				at: benchNow !== null && frame ? `${frame.lat.toFixed(2)},${frame.lon.toFixed(2)}` : null };
			onperf?.(perf);
			benchWaiter?.(perf);
		}, observed);
		if (observed) {
			longTasks = new PerformanceObserver((list) => {
				for (const e of list.getEntries()) meter?.longTask(e.startTime, e.duration);
			});
			longTasks.observe({ type: 'longtask' });
		}
	}

	/** every layer loaded and quiet, and the names judged on a frame drawn since the last change (a verdict from
	 * before the far terrain loaded took 1,600 of 1,650 names for seen: the workbench, 2026-10-02). Never without
	 * terrain (earth unreachable): a waiter on data-settled then times out, and data-error says why */
	function settle() {
		const st = terrain?.stats;
		if (!st) return;
		settled = st.wanted > 0 && st.loading === 0 && lastAsk !== 'soon' && atlasOpened !== 'opening' &&
			!authoredOpening && (!authored || authored.settled) &&
			(!atlas || (atlas.idle && !atlas.error && !atlasFailed)) && (!buildings || buildings.settled) && (!footprints || footprints.settled) && (!atlasCameras || atlasCameras.settled) && !labelPool?.stats.loading &&
			(!labelPool || !worldNames?.judging || worldNames.judgedAt >= lastChange);
	}

	/** ask for one frame; many asks before it lands are one frame */
	function draw() {
		if (!raf && !destroyed) raf = requestAnimationFrame(render);
	}

	/** the location the effect below last saw: a new one named landAtEye is a pick, however near flight's path */
	let lastAt = '';
	let lastEye = untrack(() => eyeM);
	// a move of the observer (the app's location state) or of the view; one flight did not make lands it
	$effect(() => {
		void lat; void lon; void bearing; void pitch; void eyeM; void fov;
		untrack(() => {
			const at = `${lat},${lon}`, moved = at !== lastAt;
			if (eyeM !== lastEye) sharedAltitude = null;
			else if (lastAt && moved) releaseSharedAltitude();
			lastEye = eyeM;
			lastAt = at;
			const off = flying ? offPathM(lat, lon) : 0;
			const offText = Number.isFinite(off) ? `${off.toFixed(1)} m off the flight path` : 'before flight reported';
			// a photo inside the range circle lies near the path: within a map pixel of it (1/70 of the circle, at any
			// zoom) the echo test alone took the pick for flight's own report and did not land
			if (flying && landAtEye && moved) land(`the app moved to a point seen from the eye height, ${offText}`);
			else if (off > echoTolerance())
				land(`the map moved ${offText} (an echo is within ${echoTolerance().toFixed(1)} m)`, true);
			else if (flying && lookSent !== null && turnedFrom(bearing, lookSent) > BEARING_ECHO_DEG) turnFlightTo(bearing);
			ensureFrame();
		});
		draw();
	});

	function resize() {
		if (!renderer || !camera || !host) return;
		const w = host.clientWidth, h = host.clientHeight;
		if (!w || !h) return;
		renderer.setSize(w, h, false);
		camera.aspect = w / h;
		draw();
	}

	// ---- input: one finger looks, wheel/pinch zooms, two fingers travel ----
	const pointers = new Map<number, Point>();
	let pair: TouchPair | null = null;
	const travel = new TouchTravel();
	let gestureFrame = 0;

	function flushGesture() {
		if (gestureFrame) cancelAnimationFrame(gestureFrame);
		gestureFrame = 0;
		const next = touchPair([...pointers.values()]);
		const previous = pair;
		pair = next;
		if (!previous || !next) return;
		const delta = travel.move(next.x - previous.x, next.y - previous.y);
		if (delta && camera && frame && three && flight) {
			// Touch displacement is direct, with no momentum; only the keys or height stick need the fly loop.
			takeOff(false);
			const position = camera.position.toArray() as Vec3;
			const [la, lo, altitude] = frame.toGeodetic(...position);
			const groundHeight = terrain?.heightAt(la, lo) ?? standOn;
			const heading = headingOf(camera.getWorldDirection(new three.Vector3()).toArray() as Vec3, localAxes(frame, position)).bearing;
			camera.position.set(...groundDrag(frame, position, heading, delta.x, delta.y,
				touchMetresPerPixel(altitude - groundHeight, fov, host.clientHeight)));
			keepAboveGround();
			report(false);
			draw();
		}
		if (previous.distance > 0 && next.distance > 0 && previous.distance !== next.distance) {
			zoom = scaledFov(fov, previous.distance / next.distance);
		}
	}

	function degPerPx() {
		return fov / Math.max(1, host.clientHeight);
	}
	function onpointerdown(e: PointerEvent) {
		flushGesture();
		if (flying && pointers.size === 2) report(true);
		autoFolded = true;
		// the keys fly only while the scene has focus, so the app's own shortcuts keep theirs
		host.focus({ preventScroll: true });
		host.setPointerCapture(e.pointerId);
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		pair = touchPair([...pointers.values()]);
		travel.reset();
	}
	function onpointermove(e: PointerEvent) {
		const last = pointers.get(e.pointerId);
		if (!last) return;
		if (pointers.size === 2) {
			pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			if (!gestureFrame) gestureFrame = requestAnimationFrame(flushGesture);
			return;
		}
		if (pointers.size !== 1) {
			pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			return;
		}
		const k = degPerPx();
		const dx = e.clientX - last.x, dy = e.clientY - last.y;
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (flying && flight && camera) {
			// the drag grabs the view as on the ground: the same angle per pixel, turned the way the hand moves
			const px = (k * Math.PI) / 180 / (LOOK_RAD_PER_PX * lookScale(camera));
			flight.look(-dx * px, -dy * px);
			takeOff();
			return;
		}
		const nb = (((bearing - dx * k) % 360) + 360) % 360;
		const np = Math.max(-89, Math.min(89, pitch + dy * k));
		onlook?.({ bearing: nb, pitch: np });
	}
	function onpointerup(e: PointerEvent) {
		if (!pointers.has(e.pointerId)) return;
		flushGesture();
		if (flying && pointers.size === 2) report(true);
		pointers.delete(e.pointerId);
		pair = touchPair([...pointers.values()]);
		travel.reset();
	}
	/** the height stick's pull, -1..1, squared with its sign (a small pull is fine control, a full one fast):
	 * standing, the eye rises or sinks by STICK_RISE e-folds a second at full pull (2 m to 900 m in about 4 s);
	 * flying, it thrusts straight up or down from the earth (earthUpThrust), where R/F thrust along the camera's own up */
	let stick = 0;
	let stickFrame = 0, stickT = 0;
	const STICK_RISE = 1.5;
	function onstick(d: number) {
		stick = d * Math.abs(d);
		if (!d) return;
		if (flying) { if (!flyFrame) flyFrame = requestAnimationFrame(fly); }
		else if (!stickFrame) { stickT = 0; stickFrame = requestAnimationFrame(rise); }
	}
	function rise(t: number) {
		stickFrame = 0;
		if (!stick || flying || destroyed) return;
		const dt = stickT ? Math.min(0.1, (t - stickT) / 1000) : 0;
		stickT = t;
		if (dt) raise(Math.exp(STICK_RISE * stick * dt));
		stickFrame = requestAnimationFrame(rise);
	}
	function raise(factor: number) {
		const current = sharedAltitude === null ? eyeM : sharedAltitude - standOn;
		sharedAltitude = null;
		const next = Math.max(MIN_EYE_M, Math.min(MAX_EYE_M, current * factor));
		if (next !== eyeM) oneye?.(next);
		draw();
	}
	function onwheel(e: WheelEvent) {
		e.preventDefault();
		if (!e.deltaY) return;
		zoom = wheelFov(fov, e.deltaY, e.deltaMode, host.clientHeight);
	}
	function setFlySpeed(value: number) {
		if (!Number.isFinite(value) || value <= 0) return;
		flySpeed = boundedFlySpeed(value);
		keep(FLY_SPEED_PREF, String(flySpeed));
	}
	function onkeydown(e: KeyboardEvent) {
		if (keyBelongsToControl(e, false) || e.ctrlKey || e.metaKey || e.altKey) return;
		if (e.code === 'Escape' && flying) {
			land('Esc');
			e.preventDefault();
			return;
		}
		const z = zoomedFov(fov, e, ZOOM_PLUS_MINUS);
		if (z !== null) {
			zoom = z;
			e.preventDefault();
			return;
		}
		if (flyKeys.press(e.code)) {
			e.preventDefault();
			takeOff();
		}
	}
	function onkeyup(e: KeyboardEvent) {
		flyKeys.release(e.code);
	}
	function onfocusout(e: FocusEvent) {
		if (!host.contains(e.relatedTarget as Node | null)) flyKeys.clear();
	}

	let observer: ResizeObserver | null = null;
	onMount(async () => {
		if (atlasUrl) void labelAtlasVersions(atlasUrl);
		try {
			const THREE = await import('three');
			if (destroyed) return;
			three = THREE;
			const name = rendererName();
			software = name === null ? null : isSoftwareRenderer(name);
			antialias = antialiased(layers.quality.antialias, software);
			({ renderer, depthMode } = createWorldRenderer(THREE, { reversed: true, antialias }));
			basePixelRatio = renderer.getPixelRatio();
			startMeter(renderer);
			scratch = new THREE.Vector3();
			flight = new Flight(THREE, flyKeys, flySpeed);
			renderer.domElement.dataset.testid = `${testid}-canvas`;
			host.prepend(renderer.domElement);
			scene = new THREE.Scene();
			scene.background = new THREE.Color(0x9ec3e6);
			camera = new THREE.PerspectiveCamera(fovY, 1.6, 0.5, 100_000);
			observer = new ResizeObserver(resize);
			observer.observe(host);
			resize();
			foldTimer = setTimeout(() => (autoFolded = true), 5000);
			ensureFrame();
			draw();
		} catch (e) {
			if (!destroyed) error = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
		void connectEarth();
	});

	/** earth's channel: its layers once it answers; until then the scene flies without them, and asks again */
	async function connectEarth() {
		earthRetry = 0;
		try {
			const e = await loadEarth(earthUrl, channel, { signal: abort.signal });
			if (destroyed) return;
			earthError = null;
			earth = e;
		} catch (e) {
			if (destroyed) return;
			earthError = `earth unreachable (${e instanceof Error ? e.message : String(e)}): no terrain, aerial photo or names; `
				+ `asking again every ${EARTH_RETRY_MS / 1000} s`;
			earthRetry = setTimeout(() => void connectEarth(), EARTH_RETRY_MS);
		}
	}

	let labelGeneration = 0;
	async function labelAtlasVersions(url: string) {
		// the channels may change while their pointers are read: only the last read's labels are offered
		const generation = ++labelGeneration;
		const found = await Promise.all(atlasChannels.map((ch) => loadTowns(url, ch, { signal: abort.signal }).then(
			(p) => {
				const kinds = new Set(p.towns.map((e) => e.resolution));
				const kind = kinds.size > 1 ? 'mixed' : kinds.has('full') ? 'every point' : 'saved points';
				const points = p.towns.reduce((n, e) => n + e.points, 0);
				return { channel: ch, label: `${ch} · ${p.towns.map((e) => e.town.label).join(', ')} · ${kind} · ${(points / 1e6).toFixed(0)} M` };
			},
			() => null)));
		if (!destroyed && generation === labelGeneration) atlasOptions = found.filter((o) => o !== null);
	}

	// the atlas opens once the scene is up (reading its hierarchy must not hold the terrain back), and again on every
	// switch of version; a re-layout of the frame only moves it (ensureFrame)
	const sceneUp = $derived(frame !== null);
	let atlasGeneration = 0;
	// a new budget opens the atlas again too: the residency's budget is fixed when it is made (WorldResidency)
	$effect(() => {
		const ch = layers.atlas;
		// the draw budget as it applies here (under the quality's cap); the held one as chosen
		const drawMiB = effectiveDrawMiB(layers.atlasMiB, layers.quality, software), heldMiB = layers.atlasHeldMiB;
		if (sceneUp && atlasUrl) untrack(() => void switchAtlas(atlasUrl, ch, drawMiB, heldMiB));
	});

	async function switchAtlas(url: string, ch: string | null, drawMiB: number, heldMiB: number) {
		const generation = ++atlasGeneration;
		if (atlas) {
			scene?.remove(atlas.object);
			atlas.dispose();
		}
		atlas = null;
		atlasFailed = null;
		atlasVersions = [];
		atlasTowns = [];
		atlasState = '';
		atlasError = null;
		atlasOpened = 'none';
		draw();
		if (ch === null) return;
		atlasOpened = 'opening';
		atlasState = 'opening';
		try {
			const { loaded, failed } = await loadAtlases(url, ch, { signal: abort.signal });
			if (destroyed || generation !== atlasGeneration || !frame || !three || !scene) return;
			const said = failed.map((f) => `${f.entry.town.label}: ${f.error}`).join('; ');
			if (!loaded.length) throw new Error(said);
			// every town in one cloud and one budget (AtlasCloud), each from its own town's origin: one Frame a town, which
			// its cameras below are placed in too
			const frames = loaded.map((a) => new Frame(...a.version.origin));
			const cloud = new AtlasCloud(three, { towns: loaded.map((a, i) => ({ label: a.entry.town.label, treeUrl: a.treeUrl,
				frame: frames[i] })), scene: frame, requests, drawMiB, heldMiB,
				sizing: untrack(() => ({ ...layers.atlasSizing })), onChange: () => draw() });
			try {
				await cloud.open();
			} catch (e) {
				cloud.dispose();
				throw new Error([said, e instanceof Error ? e.message : String(e)].filter(Boolean).join('; '));
			}
			if (destroyed || generation !== atlasGeneration) { cloud.dispose(); return; }
			// a re-layout or a point sizing chosen during the open went by while atlas was null: today's, then
			cloud.setScene(frame!);
			cloud.setPointSizing({ ...layers.atlasSizing });
			atlas = cloud;
			atlasFailed = said || null;
			const open = new Set(cloud.openTowns);
			atlasVersions = loaded.filter((_, i) => open.has(i)).map((a) => a.version);
			atlasTowns = loaded.map((a, i) => ({ label: a.entry.town.label, camerasUrl: a.camerasUrl, frame: frames[i] }))
				.filter((_, i) => open.has(i));
			scene.add(cloud.object);
			atlasOpened = 'open';
			changed();
		} catch (e) {
			if (destroyed || generation !== atlasGeneration) return;
			atlasOpened = 'none';
			atlasState = '';
			atlasError = `atlas: ${e instanceof Error ? e.message : String(e)}`;
			draw();
		}
	}

	onDestroy(() => {
		destroyed = true;
		abort.abort();
		if (raf) cancelAnimationFrame(raf);
		if (flyFrame) cancelAnimationFrame(flyFrame);
		if (namesRepaint) cancelAnimationFrame(namesRepaint);
		if (retry) clearTimeout(retry);
		if (earthRetry) clearTimeout(earthRetry);
		if (gestureFrame) cancelAnimationFrame(gestureFrame);
		if (stickFrame) cancelAnimationFrame(stickFrame);
		if (foldTimer) clearTimeout(foldTimer);
		if (restTimer) clearTimeout(restTimer);
		if (namesTimer) clearTimeout(namesTimer);
		longTasks?.disconnect();
		atlas?.dispose();
		buildings?.dispose();
		footprints?.dispose();
		mvtWorker?.dispose();
		atlasCameras?.dispose();
		labelPool?.dispose();
		worldNames?.dispose();
		depthTarget?.dispose();
		terrain?.dispose();
		unprogress();
		requests.dispose();
		observer?.disconnect();
		renderer?.dispose();
		renderer?.domElement.remove();
	});
</script>

<!-- role="application" is ARIA's role for a widget that takes its own pointer and keys (here: look, rise, fly);
	 svelte's list counts it non-interactive -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	class="world-scene"
	bind:this={host}
	bind:clientWidth={width}
	data-testid={testid}
	data-ready={!loading && !error}
	data-depth={depthMode}
	data-tiles={tiles}
	data-settled={settled}
	data-atlas={atlasState}
	data-layers={JSON.stringify(layers)}
	data-names={namesAttr}
	data-perf={perf ? JSON.stringify(perf) : ''}
	{onpointerdown}
	{onpointermove}
	{onpointerup}
	onpointercancel={onpointerup}
	onlostpointercapture={onpointerup}
	{onwheel}
	{onkeydown}
	{onkeyup}
	{onfocusout}
	tabindex="0"
	data-flying={flying}
	data-fov={fov.toFixed(2)}
	data-eye-m={eyeM.toFixed(1)}
	data-bearing={bearing.toFixed(2)}
	data-pitch={pitch.toFixed(2)}
	data-buildings={buildingsAttr}
	data-authored-models={authoredDrawn}
	data-footprints={footprintsAttr}
	data-atlas-cameras={camerasAttr}
	data-frame={frame ? `${frame.lat.toFixed(4)},${frame.lon.toFixed(4)}` : ''}
	data-fly-speed={flySpeed.toFixed(1)}
	role="application"
	aria-label="3D world: drag to look around, scroll or pinch to zoom, drag two fingers up or down to move forward or backward and sideways to sidestep; the stick raises or lowers the camera"
>
	<canvas class="names" bind:this={namesCanvas} data-testid="{testid}-names"></canvas>
	<canvas class="compass" bind:this={compassCanvas} data-testid="{testid}-compass" data-heading={headingAttr}></canvas>
	<!-- the loading overlay, as the workbench shows it; its own pointer and wheel, so its list scrolls and its controls
		 click under the scene's capture -->
	<div class="loading" role="region" aria-label="Loading" onpointerdown={(e) => e.stopPropagation()} onwheel={(e) => e.stopPropagation()}
		data-testid="{testid}-status" data-error={sceneError}>
		<WorldRequestPanel {requests} {progress} floating={false}
			system={error ?? (loading ? 'Loading the 3D world…' : sceneError)}
			systemError={!!sceneError} />
	</div>
	{#if !loading && !error}
		<WorldSceneControls bind:layers {onstick} {flySpeed} onflyspeed={setFlySpeed} onshare={onshare ? shareView : undefined} zoomKeys={ZOOM_PLUS_MINUS.label} ground={!!urls} ortho={!!urls?.orthoUrl} models={!!urls?.modelsUrl} osm={!!urls?.osmUrl} names={!!urls?.namesUrl}
			atlas={atlasOptions} authoredModels={!!authoredModels} {testid} {software} onbench={runBench} />
	{/if}
	{#if bench}
		<div class="bench" role="status" data-testid="{testid}-bench" data-done={bench.done} onpointerdown={(e) => e.stopPropagation()}>
			{#if !bench.done}
				<div>Perf test {bench.i}/{bench.n}: {bench.step}</div>
				<button type="button" onclick={() => (benchCancel = true)} data-testid="{testid}-bench-stop">stop</button>
			{:else}
				<div>Perf test {bench.step} (run {bench.run}): frames, gap median/p95; * still loading</div>
				<table>
					<thead><tr><th></th>{#each BENCH_MOVES as m (m.name)}<th>{m.name}</th>{/each}</tr></thead>
					<tbody>
						{#each benchSummary(bench.results) as row (row.set)}
							<tr><td>{row.set}</td>{#each row.cells as c, i (i)}<td>{c}</td>{/each}</tr>
						{/each}
					</tbody>
				</table>
				<button type="button" onclick={() => (bench = null)} data-testid="{testid}-bench-close">close</button>
			{/if}
		</div>
	{/if}
	{#if layers.readout && readout}
		<div class="readout" role="status" data-testid="{testid}-readout" title="Heights over the ellipsoid, as earth serves them (sea level here is about 44 m)"
			onpointerdown={(e) => e.stopPropagation()}>{readout}{#if landed}<br />{landed}{/if}{#if perf}<br /><span
				data-testid="{testid}-perf">{perfLine(perf)} · {perf.width}×{perf.height} @{perf.dpr}{perf.software ? ' · software' : ''}</span>{/if}</div>
	{/if}
	{#if flying}
		<div class="flight" role="status" data-testid="{testid}-flight" onpointerdown={(e) => e.stopPropagation()}>
			<span>flying · {flySpeedLabel(flySpeed)}</span>
			<button type="button" onclick={() => land('the Land button')} data-testid="{testid}-land" title="Back to the map's point (Esc)">Land</button>
		</div>
	{/if}
	{#if credits.length}
		<!-- its own pointer events: the scene captures a pointer that goes down on it, and a link or button
			 under that capture never gets its click -->
		<div class="credits" bind:this={creditsEl} role="note" data-testid="{testid}-credits" data-open={creditsOpen} onpointerdown={(e) => e.stopPropagation()}>
			<button type="button" class="credits-toggle" aria-expanded={creditsOpen} title={creditsOpen ? 'Hide credits' : 'Credits'}
				data-testid="{testid}-credits-toggle" onclick={() => (creditsToggled = !creditsOpen)}>ⓘ</button>
			{#if creditsOpen}
				{#each credits as c, i (i)}
					{#if i}<span>{' · '}</span>{/if}<a href={c.terms_url ?? c.url} target="_blank" rel="noopener">{c.text}</a
					>{#if c.changes}<span class="changes">{` (${c.changes})`}</span>{/if}
				{/each}
			{/if}
		</div>
	{/if}
</div>

<style>
	.world-scene {
		position: relative;
		isolation: isolate;
		width: 100%;
		height: 100%;
		overflow: hidden;
		touch-action: none;
		background: #9ec3e6;
	}
	/* a pointer's focus draws no ring; the keyboard's does */
	.world-scene:focus:not(:focus-visible) {
		outline: none;
	}
	.world-scene :global(canvas) {
		display: block;
		width: 100%;
		height: 100%;
	}
	/* over the WebGL canvas, under every control; the pointer goes through to the scene */
	.names,
	.compass {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	/* a host whose own UI overlaps the scene's top edge moves the overlay and the controls clear with
	   --world-scene-inset-top; the overlay stops short of the controls' button */
	.loading {
		position: absolute;
		top: var(--world-scene-inset-top, 8px);
		left: 8px;
		right: 52px;
	}
	/* the perf test's progress and summary, over the top of the scene, clear of the host's own buttons */
	.bench {
		position: absolute;
		top: calc(var(--world-scene-inset-top, 8px) + 8px);
		left: 50%;
		transform: translateX(-50%);
		max-width: calc(100% - 16px);
		padding: 6px 10px;
		background: rgba(10, 14, 20, 0.75);
		color: #eef2f7;
		font-size: 12px;
		border-radius: 6px;
		z-index: 2;
	}
	.bench table {
		border-collapse: collapse;
		margin: 4px 0;
	}
	.bench td,
	.bench th {
		padding: 1px 6px;
		text-align: left;
		white-space: nowrap;
	}
	.readout {
		position: absolute;
		left: 8px;
		right: 56px;
		bottom: calc(var(--world-scene-credits-bottom, 0px) + 60px);
		padding: 4px 8px;
		border-radius: 6px;
		background: rgba(19, 25, 35, 0.8);
		color: #eee;
		font: 11px ui-monospace, monospace;
		overflow-wrap: anywhere;
		pointer-events: auto;
		width: fit-content;
	}
	.flight {
		position: absolute;
		left: 8px;
		bottom: calc(var(--world-scene-credits-bottom, 0px) + 28px);
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 4px 4px 4px 10px;
		border-radius: 16px;
		background: rgba(19, 25, 35, 0.85);
		color: #eee;
		font: 12px system-ui, sans-serif;
	}
	.flight button {
		padding: 3px 10px;
		border: 0;
		border-radius: 12px;
		background: #eee;
		color: #131923;
		font: inherit;
		cursor: pointer;
	}
	/* a host whose own UI overlaps the scene's corner moves the line clear with these two */
	.credits {
		position: absolute;
		right: var(--world-scene-credits-right, 0px);
		bottom: var(--world-scene-credits-bottom, 0px);
		max-width: calc(100% - var(--world-scene-credits-right, 0px));
		padding: 2px 6px;
		background: rgba(255, 255, 255, 0.7);
		color: #333;
		font: 10px system-ui, sans-serif;
		text-align: right;
	}
	.credits a {
		color: inherit;
	}
	.credits-toggle {
		margin-right: 4px;
		padding: 0 2px;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-size: 13px;
		line-height: 1;
		vertical-align: middle;
		cursor: pointer;
	}
	.credits[data-open='false'] {
		border-radius: 4px 0 0 0;
	}
</style>
