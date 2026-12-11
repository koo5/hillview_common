<script lang="ts">
	/**
	 * The scene's layer controls (ea07): one small button in a corner, opening a panel of what the scene draws. A
	 * layer the channel does not have is not offered. Its own pointer events, as the credit line's: the scene captures
	 * a pointer that goes down on it, and a control under that capture never gets its click.
	 */
	import { NAMES_REACH, type SceneLayers } from './sceneLayers';
	import { FLY_LAYOUTS, MIN_FLY_MPS, MAX_FLY_MPS } from './flight';
	import { WORLD_POINT_BUDGETS } from './worldPointBudget';
	import { POINT_SIZING } from './pointSizing';
	import { LEVEL_NAMES, QUALITY, atLevel, effectiveQuality, levelOf } from './sceneQuality';
	import HeightStick from './HeightStick.svelte';

	let { layers = $bindable(), onstick, onshare, flySpeed, onflyspeed, zoomKeys, ground, ortho, models, authoredModels, osm, names, atlas, testid, software, onbench }: {
		layers: SceneLayers;
		flySpeed: number;
		onflyspeed: (speed: number) => void;
		onshare?: () => Promise<string | void>;
		/** the height stick's deflection, -1..1, 0 when let go (HeightStick) */
		onstick: (d: number) => void;
		/** how the scene zooms, said after the flight keys (flight.ts ZoomKeys.label) */
		zoomKeys: string;
		/** earth answers: its ground can be chosen (without it the scene still flies, over the atlas) */
		ground: boolean;
		/** the channel has an orthophoto */
		ortho: boolean;
		/** the channel has IPR's city models */
		models: boolean;
		authoredModels: boolean;
		/** the channel has OpenStreetMap's vector tiles (buildings, roads, walls, water) */
		osm: boolean;
		/** the channel has place names */
		names: boolean;
		/** the atlas versions offered, each with what its pointer says; empty without an atlas */
		atlas: { channel: string; label: string }[];
		testid: string;
		/** this browser draws the frame in software (the scene's reading of its renderer); null where not known */
		software: boolean | null;
		/** starts the perf test (sceneBench): the scene goes through its sets and moves, an overlay says where */
		onbench?: () => void;
	} = $props();

	let open = $state(false);
	/** the draw budget capped by the quality here (sceneQuality.effectiveDrawMiB) */
	const pointsCap = $derived(effectiveQuality(layers.quality, software).pointsCapMiB);
	const capped = $derived(pointsCap > 0 && layers.atlasMiB > pointsCap);
	let root = $state<HTMLDivElement>();
	let sharing = $state(false);
	let shareStatus = $state('');
	async function share() {
		sharing = true;
		shareStatus = '';
		try {
			shareStatus = (await onshare?.()) || 'Link shared';
		} catch {
			shareStatus = 'Could not share link. Please try again.';
		} finally {
			sharing = false;
		}
	}

	function onwindowpointerdown(e: PointerEvent) {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}
	function onkeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') open = false;
	}
	/** the slider shows the level the scene draws at: under auto on a box without a GPU, the software level */
	const softwareAuto = $derived(software === true && layers.quality.deviceProfile === 'auto');
	const levelShown = $derived(levelOf(effectiveQuality(layers.quality, software)));
</script>

<svelte:window {onkeydown} onpointerdown={onwindowpointerdown} />

<div class="controls" role="group" aria-label="Scene" bind:this={root} onpointerdown={(e) => e.stopPropagation()} onwheel={(e) => e.stopPropagation()}
	data-testid="{testid}-controls">
	<button type="button" class="toggle" aria-expanded={open} aria-label="Layers" title="Layers"
		onclick={() => (open = !open)} data-testid="{testid}-layers-toggle">
		<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
			<path d="M12 3 2 8l10 5 10-5-10-5Zm-7.6 9L2 13.2l10 5 10-5-2.4-1.2L12 15.8 4.4 12Zm0 4L2 17.2l10 5 10-5-2.4-1.2L12 19.8 4.4 16Z" />
		</svg>
	</button>
	{#if !open}
		<!-- under the layers button; the open panel takes its place -->
		<HeightStick {onstick} {testid} />
	{/if}
	{#if open}
		<div class="panel" role="group" aria-label="Layers" data-testid="{testid}-layers">
			{#if onshare}
				<fieldset>
					<button type="button" class="share" onclick={share} disabled={sharing} data-testid="{testid}-share-link">{sharing ? 'Sharing…' : 'Share link'}</button>
					{#if shareStatus}<p class="share-status" role="status" data-testid="{testid}-share-status">{shareStatus}</p>{/if}
				</fieldset>
			{/if}
			{#if ground}
				<fieldset>
					<legend>Ground</legend>
					<label title="hidden, its heights still carry the camera and OSM"><input type="checkbox" bind:checked={layers.terrainShown} data-testid="{testid}-terrain-shown" /> terrain</label>
					<label><input type="radio" bind:group={layers.terrain} value="bare" data-testid="{testid}-terrain-bare" /> bare terrain</label>
					<label><input type="radio" bind:group={layers.terrain} value="surface" data-testid="{testid}-terrain-surface" /> surface (roofs, trees)</label>
					{#if ortho}
						<label><input type="checkbox" bind:checked={layers.ortho} disabled={!layers.terrainShown} data-testid="{testid}-ortho" /> aerial photo</label>
					{/if}
				</fieldset>
			{/if}
			{#if models || authoredModels || osm || names}
				<fieldset>
					<legend>On the ground</legend>
					{#if names}
						<label><input type="checkbox" bind:checked={layers.names} data-testid="{testid}-names-toggle" /> place names</label>
						{#if layers.names}
							<label title="how far names are drawn: every kind's distance times this, or all the way to the horizon (as far as earth answers, 1000 km): for still pictures, whatever it costs">
								reach
								<select bind:value={layers.namesReach} data-testid="{testid}-names-reach">
									{#each NAMES_REACH as r (r)}
										<option value={r}>{r === 1 ? 'normal' : r === 'horizon' ? 'to the horizon' : `x${r}`}</option>
									{/each}
								</select>
							</label>
						{/if}
					{/if}
					{#if models}
						<label title="IPR Praha's 3D city models"><input type="checkbox" bind:checked={layers.models} data-testid="{testid}-models" /> city models</label>
					{/if}
					{#if authoredModels}
						<label><input type="checkbox" bind:checked={layers.authoredModels} data-testid="{testid}-authored-models" /> authored street models</label>
					{/if}
					{#if osm}
						<label title="outlines raised to their tagged height, else 3 m a floor, else 3 m"><input type="checkbox" bind:checked={layers.osmBuildings} data-testid="{testid}-osm-buildings" /> OSM buildings</label>
						<label title="laid on the terrain"><input type="checkbox" bind:checked={layers.osmRoads} data-testid="{testid}-osm-roads" /> OSM roads</label>
						<label title="retaining walls, laid on the terrain"><input type="checkbox" bind:checked={layers.osmWalls} data-testid="{testid}-osm-walls" /> OSM walls</label>
						<label title="rivers, streams and shores, laid on the terrain"><input type="checkbox" bind:checked={layers.osmWater} data-testid="{testid}-osm-water" /> OSM water</label>
					{/if}
				</fieldset>
			{/if}
			<fieldset>
				<legend>Fly</legend>
				<label>Speed <input type="number" min={MIN_FLY_MPS} max={MAX_FLY_MPS} step="any" value={flySpeed}
					onchange={e => onflyspeed(e.currentTarget.valueAsNumber)} data-testid="{testid}-fly-speed-input" /> m/s</label>
				<p class="fly-keys" data-testid="{testid}-fly-keys">click the view, then {FLY_LAYOUTS.qwerty.label} · {zoomKeys}</p>
				<p>Scroll or pinch to zoom. Drag two fingers up/down to move forward/backward, sideways to sidestep. Use the stick to rise or sink.</p>
			</fieldset>
			<fieldset>
				<legend>Readout</legend>
				<label><input type="checkbox" bind:checked={layers.readout} data-testid="{testid}-readout-toggle" /> heights (camera, ground, landings)</label>
				<label title="the bearing under each part of the view, along its foot"><input type="checkbox" bind:checked={layers.compass} data-testid="{testid}-compass-toggle" /> compass</label>
			</fieldset>
			<!-- what a frame may cost (sceneQuality): the moving choices apply until the view rests, then it is drawn in full -->
			<fieldset data-testid="{testid}-quality">
				<legend>Performance</legend>
				{#if onbench}
					<button type="button" class="bench-start" title="flies, turns and climbs from here under several of these choices in turn, measuring each; yours come back after it (a few minutes)"
						onclick={() => { open = false; onbench(); }} data-testid="{testid}-bench-start">run perf test</button>
				{/if}
				<label class="level" title="every detail choice below at once, lowest to highest; which layers are drawn stays with their checkboxes">
					quality
					<input type="range" min="0" max={LEVEL_NAMES.length - 1} step="1" value={levelShown ? LEVEL_NAMES.indexOf(levelShown) : LEVEL_NAMES.indexOf('medium')}
						oninput={(e) => (layers.quality = atLevel(layers.quality, LEVEL_NAMES[Number(e.currentTarget.value)]))}
						data-testid="{testid}-quality-level" />
					<span data-testid="{testid}-quality-level-name">{levelShown ?? 'custom'}{softwareAuto ? ' (auto: no GPU)' : ''}</span>
				</label>
				<label title="auto: where this browser draws without a GPU, the scene draws at the lowest quality and fewer points; as chosen: as set here">
					for this device
					<select bind:value={layers.quality.deviceProfile} data-testid="{testid}-quality-profile">
						<option value="auto">auto</option>
						<option value="chosen">as chosen</option>
					</select>
					{#if software}<span class="note" data-testid="{testid}-quality-software">this browser draws without a GPU</span>{/if}
				</label>
				<label title="the most of the point clouds drawn, whatever their own budget: fewer points, cheaper frames">
					points at most
					<select bind:value={layers.quality.pointsCapMiB} data-testid="{testid}-quality-points-cap">
						{#each QUALITY.pointsCapMiB as m (m)}
							<option value={m}>{m === 0 ? 'as budgeted' : `${m} MiB`}</option>
						{/each}
					</select>
				</label>
				<label title="drawn at this share of the resolution once the view rests: below full, a box without a GPU settles much sooner">
					at rest
					<select bind:value={layers.quality.stillScale} data-testid="{testid}-quality-still-scale">
						{#each QUALITY.stillScale as s (s)}
							<option value={s}>{s === 1 ? 'full' : `${Math.round(s * 100)} %`} resolution</option>
						{/each}
					</select>
				</label>
				<label title="drawn at this share of the resolution while the view moves, at the resolution at rest once it rests">
					while moving
					<select bind:value={layers.quality.movingScale} data-testid="{testid}-quality-moving-scale">
						{#each QUALITY.movingScale as s (s)}
							<option value={s}>{s === 1 ? 'full' : `${Math.round(s * 100)} %`} resolution</option>
						{/each}
					</select>
				</label>
				{#if names}
					<label title="how often at most the names are checked against the hills that hide them: each check draws the frame once more; between checks they keep the last answer, and a view at rest is always checked">
						names checked
						<select bind:value={layers.quality.namesCheckMs} data-testid="{testid}-quality-names-check">
							{#each QUALITY.namesCheckMs as ms (ms)}
								<option value={ms}>{ms === 0 ? 'every frame' : ms < 1000 ? `every ${ms / 1000} s` : `every ${ms / 1000} s at most`}</option>
							{/each}
						</select>
					</label>
				{/if}
				<label title="how many terrain tiles a frame draws: fewer is cheaper; the finest detail stays reachable, on fewer tiles">
					terrain tiles
					<select bind:value={layers.quality.terrainTiles} data-testid="{testid}-quality-terrain-tiles">
						{#each QUALITY.terrainTiles as t (t)}
							<option value={t}>{t === 1 ? 'all' : `${Math.round(t * 100)} %`}</option>
						{/each}
					</select>
				</label>
				<label title="where the terrain's detail goes: further from the far ground to the near; zooming in counts as coming nearer. Costs the same">
					terrain far detail
					<select bind:value={layers.quality.terrainFalloff} data-testid="{testid}-quality-terrain-falloff">
						{#each QUALITY.terrainFalloff as f (f)}
							<option value={f}>{f === 0 ? 'as near' : f <= 0.5 ? 'gently less' : f <= 1 ? 'less' : 'much less'}</option>
						{/each}
					</select>
				</label>
				<label title="half the terrain tiles while the view moves, refined once it rests">
					<input type="checkbox" bind:checked={layers.quality.terrainCoarserMoving} data-testid="{testid}-quality-terrain-moving" /> coarser terrain while moving
				</label>
				{#if ortho}
					<label title="the aerial photo as sharp as the screen needs, or a zoom or two coarser: less to load and hold">
						photo detail
						<select bind:value={layers.quality.photoDetail} data-testid="{testid}-quality-photo">
							{#each QUALITY.photoDetail as d (d)}
								<option value={d}>{d === 1 ? 'full' : d === 0.5 ? 'half' : 'quarter'}</option>
							{/each}
						</select>
					</label>
				{/if}
				<label title="smooth edges; auto leaves them off where the browser draws without a GPU. Changing them starts the 3D view again">
					smooth edges
					<select bind:value={layers.quality.antialias} data-testid="{testid}-quality-antialias">
						<option value="auto">auto</option>
						<option value="on">on</option>
						<option value="off">off</option>
					</select>
				</label>
				{#if osm}
					<label title="no see-through walls: cheaper to draw, and the nearest wall hides the rest">
						<input type="checkbox" bind:checked={layers.quality.solidBuildings} data-testid="{testid}-quality-solid-buildings" /> solid OSM buildings
					</label>
				{/if}
			</fieldset>
			{#if atlas.length}
				<fieldset>
					<legend>Point cloud</legend>
					<label><input type="radio" bind:group={layers.atlas} value={null} data-testid="{testid}-atlas-off" /> off</label>
					{#each atlas as a (a.channel)}
						<label><input type="radio" bind:group={layers.atlas} value={a.channel} data-testid="{testid}-atlas-{a.channel}" /> {a.label}</label>
					{/each}
					{#if layers.atlas !== null}
						<!-- two budgets, two costs (ea31): what the GPU draws, and what the page keeps of what was read; a change
							 opens the atlas again (WorldScene) -->
						<label title="the points the GPU draws each frame: what makes a frame slow on a weak GPU, or without one">
							drawn
							<select bind:value={layers.atlasMiB} data-testid="{testid}-atlas-budget">
								{#each WORLD_POINT_BUDGETS as mib (mib)}
									<option value={mib}>{mib} MiB</option>
								{/each}
							</select>
							{#if capped}<span class="note" data-testid="{testid}-atlas-budget-capped">{pointsCap} MiB at this quality</span>{/if}
						</label>
						<label title="the points the page keeps once read, drawn or not: turning back draws them again without reading them. Costs memory, not frame time">
							kept
							<select bind:value={layers.atlasHeldMiB} data-testid="{testid}-atlas-held-budget">
								{#each WORLD_POINT_BUDGETS as mib (mib)}
									<option value={mib}>{mib} MiB</option>
								{/each}
							</select>
						</label>
						<!-- each point's size on screen by its distance: `near` by the eye, going to `far` at `far from` -->
						<label title="points by the eye, on screen">
							near <input type="range" min={POINT_SIZING.nearPx.min} max={POINT_SIZING.nearPx.max} step={POINT_SIZING.nearPx.step}
								bind:value={layers.atlasSizing.nearPx} data-testid="{testid}-atlas-near-px" /> {layers.atlasSizing.nearPx} px
						</label>
						<label title="points from 'far from' on, on screen">
							far <input type="range" min={POINT_SIZING.farPx.min} max={POINT_SIZING.farPx.max} step={POINT_SIZING.farPx.step}
								bind:value={layers.atlasSizing.farPx} data-testid="{testid}-atlas-far-px" /> {layers.atlasSizing.farPx} px
						</label>
						<label title="the distance at which points reach the far size">
							far from <input type="number" min={POINT_SIZING.kneeM.min} max={POINT_SIZING.kneeM.max} step={POINT_SIZING.kneeM.step}
								value={layers.atlasSizing.kneeM} data-testid="{testid}-atlas-knee-m"
								onchange={(e) => { const v = e.currentTarget.valueAsNumber;
									if (v >= POINT_SIZING.kneeM.min && v <= POINT_SIZING.kneeM.max) layers.atlasSizing.kneeM = v;
									else e.currentTarget.value = String(layers.atlasSizing.kneeM); }} /> m
						</label>
						<label title="where each photograph was taken and which way it looked, a colour per solve">
							<input type="checkbox" bind:checked={layers.cameras} data-testid="{testid}-atlas-cameras" /> cameras
						</label>
					{/if}
				</fieldset>
			{/if}
		</div>
	{/if}
</div>

<style>
	/* a host whose own UI overlaps the scene's top edge moves the controls clear with --world-scene-inset-top */
	.controls {
		position: absolute;
		/* The credits can wrap over the bottom of the open layer panel. Keep its controls clickable. */
		z-index: 1;
		top: var(--world-scene-inset-top, 8px);
		right: 8px;
		/* the panel scrolls within the scene, however short a phone's split leaves it */
		max-height: calc(100% - var(--world-scene-inset-top, 8px) - 8px);
		/* nor wider than the scene, on a phone held upright */
		max-width: calc(100% - 16px);
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 4px;
		font: 13px system-ui, sans-serif;
		color: #1d2b3a;
	}
	.toggle {
		flex: none;
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: rgba(255, 255, 255, 0.85);
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
		cursor: pointer;
	}
	.toggle[aria-expanded='true'] {
		background: white;
	}
	.toggle path {
		fill: #1d2b3a;
	}
	/* what the scene does here unlike the choice: a software-drawn browser's caps */
	.note {
		font-size: 0.85em;
		opacity: 0.75;
	}
	.panel {
		min-height: 0;
		max-width: 100%;
		box-sizing: border-box;
		overflow: auto;
		overscroll-behavior: contain;
		padding: 6px 10px;
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.95);
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
	}
	fieldset {
		margin: 0;
		padding: 4px 0;
		border: 0;
	}
	fieldset + fieldset {
		border-top: 1px solid #dde3ea;
	}
	legend {
		padding: 0;
		font-weight: 600;
		font-size: 12px;
		color: #4a5a6c;
	}
	/* no keys to fly with on a touch-only device */
	@media (hover: none) and (pointer: coarse) {
		.fly-keys {
			display: none;
		}
	}
	p {
		max-width: 16em;
		margin: 2px 0;
		color: #4a5a6c;
		font-size: 12px;
	}
	.share {
		padding: 6px 10px;
		border: 1px solid #bbc6d1;
		border-radius: 4px;
		background: white;
		font: inherit;
		cursor: pointer;
	}
	.share-status {
		max-width: 18em;
		margin: 4px 0;
	}
	label {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 3px 0;
		/* one line where the scene is wide enough; wraps rather than pushing the panel off a narrow screen */
		/* white-space: nowrap; */
		cursor: pointer;
	}
	label > input,
	label > select {
		flex: none;
	}
	/* the sliders give way first */
	label > input[type='range'] {
		flex: 0 1 auto;
		min-width: 4em;
	}
	input[type='number'] {
		width: 7em;
	}
</style>
