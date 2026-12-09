/** What a scene draws now, for its host's readouts and receipts (the workbench's scene panel): which versions, and
 * how much of the atlas's memory budget their points take. */
export type SceneStats = {
	settled: boolean;
	/** null: no channel chosen. A chosen one is reported at once, before its pointer is read (opened false). */
	atlas: null | {
		channel: string;
		budgetMiB: number;
		/** its pointer read and its towns' versions opened; until then nothing is drawn (no versions, no points) */
		opened: boolean;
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

type Cloud = { summary: { points: number; geometryBytes: number; decodedBytes: number; limited: number }; idle: boolean };
type Version = { town: { label: string }; key: string; resolution: 'stored' | 'full' };

/** The atlas part of SceneStats: the chosen channel from the moment it is chosen, and why it draws nothing if it
 * failed to open (`error`), so a host's receipt never waits on a cloud that will not come. */
export function atlasStats(channel: string | null, budgetMiB: number, cloud: Cloud | null, versions: readonly Version[],
	error: string | null): SceneStats['atlas'] {
	if (channel === null) return null;
	const s = cloud?.summary;
	return {
		channel, budgetMiB, opened: cloud !== null,
		versions: cloud ? versions.map((v) => ({ town: v.town.label, key: v.key, resolution: v.resolution })) : [],
		points: s?.points ?? 0, geometryBytes: s?.geometryBytes ?? 0, decodedBytes: s?.decodedBytes ?? 0,
		limited: s?.limited ?? 0, idle: cloud?.idle ?? false, error
	};
}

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
