import type { SystemRef } from './system-ref';
import type { SystemGroupRef } from './system-group-ref';
import type { SystemPhase } from './types';

/** One successful update, including the final render phase and command playback. */
export interface DiagnosticsFrame {
	readonly tick: number;
	readonly screen: string | null;
	/** Group gates at the start of the update. */
	readonly disabledGroups: readonly string[];
	readonly fixedSteps: number;
	/** Seconds carried into the next frame and dropped by the catch-up cap. */
	readonly remainingTime: number;
	readonly discardedTime: number;
	readonly entityCount: number;
	readonly queries: number;
	readonly rows: number;
	readonly created: number;
	readonly removed: number;
	readonly changeMarks: number;
	readonly publications: number;
	/** Bus callbacks entered, including system wrappers that may reject delivery. */
	readonly handlers: number;
	readonly phaseTimings: Readonly<Record<SystemPhase, number>>;
	/** Only process callbacks that ran, in order of first invocation. */
	readonly systems: readonly Readonly<SystemSample>[];
}

interface SystemSample {
	readonly label: string;
	readonly phase: SystemPhase;
	readonly groups: readonly string[];
	calls: number;
	totalMs: number;
}

export function beginFrame(steps: number, sequence: number, disabledGroups: ReadonlySet<string | SystemGroupRef>) {
	return {
		steps, sequence, disabledGroups: Array.from(disabledGroups, group => typeof group === 'string' ? group : group.name),
		discardedTime: 0,
		counts: { queries: 0, rows: 0, created: 0, removed: 0, publications: 0, handlers: 0 },
		systems: new Map<string | SystemRef, SystemSample>(),
	};
}

export type FrameWork = ReturnType<typeof beginFrame>;

/** Internal to the core bundle. The public world exposes only completed frames. */
export const frameCounts = Symbol('diagnostics');

export function recordSystem(
	work: FrameWork,
	phase: SystemPhase,
	system: { label: string; ref?: SystemRef; groups?: readonly string[]; groupRefs?: readonly SystemGroupRef[] },
	elapsed: number,
): void {
	const key = system.ref ?? system.label;
	const sample = work.systems.get(key);
	if (sample) {
		sample.calls++;
		sample.totalMs += elapsed;
		return;
	}
	const groups = [...system.groups ?? []];
	system.groupRefs?.forEach(ref => groups.push(ref.name));
	work.systems.set(key, {
		label: system.label, phase,
		groups, calls: 1, totalMs: elapsed,
	});
}
