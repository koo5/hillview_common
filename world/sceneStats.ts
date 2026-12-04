/** What a scene draws now, for its host's readouts and receipts (the workbench's scene panel): which versions, and
 * how much of the atlas's memory budget their points take. */
export type SceneStats = {
	settled: boolean;
	atlas: null | {
		channel: string;
		budgetMiB: number;
		/** the versions drawn, by town label */
		versions: { town: string; key: string; resolution: 'stored' | 'full' }[];
		points: number;
		geometryBytes: number;
		decodedBytes: number;
		/** blocks the plan wants that the budget keeps out */
		limited: number;
		idle: boolean;
		error: string | null;
	};
};

/** Hands a host each changed SceneStats once: a scene draws every frame, and what it reports changes far less often. */
export function statsReporter(onstats: (stats: SceneStats) => void): (stats: SceneStats) => void {
	let last = '';
	return (stats) => {
		const said = JSON.stringify(stats);
		if (said === last) return;
		last = said;
		onstats(stats);
	};
}
