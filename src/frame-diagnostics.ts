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

export function beginFrame(steps: number, sequence: number, disabledGroups: ReadonlySet<string>) {
	return {
		steps, sequence, disabledGroups: [...disabledGroups],
		discardedTime: 0,
		counts: { queries: 0, rows: 0, created: 0, removed: 0, publications: 0, handlers: 0 },
		systems: new Map<string, SystemSample>(),
	};
}

export type FrameWork = ReturnType<typeof beginFrame>;

/** Internal to the core bundle. The public world exposes only completed frames. */
export const frameCounts = Symbol('diagnostics');

export function recordSystem(
	work: FrameWork,
	system: { label: string; phase?: SystemPhase; groups?: readonly string[] },
	elapsed: number,
): void {
	const sample = work.systems.get(system.label);
	if (sample) {
		sample.calls++;
		sample.totalMs += elapsed;
		return;
	}
	work.systems.set(system.label, {
		label: system.label, phase: system.phase ?? 'update',
		groups: [...system.groups ?? []], calls: 1, totalMs: elapsed,
	});
}
