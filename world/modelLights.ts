import type * as THREE_NS from 'three';

/** One rig for the lit model layers in a scene. Terrain and point materials have their own lighting. */
export function modelLights(three: typeof THREE_NS) {
	const group = new three.Group();
	const sun = new three.DirectionalLight(0xffffff, 2);
	sun.position.set(100, -100, 200);
	group.add(new three.AmbientLight(0xffffff, 1.5), sun, sun.target);
	return group;
}
