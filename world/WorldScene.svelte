<script lang="ts">
	/**
	 * The 3D scene (WorldSceneView), started again when a choice fixed for a WebGL context's life changes: smooth edges
	 * are the canvas's MSAA, the cheap way to them on a GPU, and a context cannot take them up or drop them (the
	 * operator 12-11). The new start reads the kept choices and the host's pose back.
	 */
	import type { ComponentProps } from 'svelte';
	import WorldSceneView from './WorldSceneView.svelte';

	let props: Omit<ComponentProps<typeof WorldSceneView>, 'onrestart'> = $props();
	let started = $state(0);
</script>

{#key started}
	<WorldSceneView {...props} onrestart={() => started++} />
{/key}
