import type ECSpresso from '../src';

export interface Item {
	key: number;
	rank: number;
}

export interface Frame {
	readonly items: readonly Item[];
	readonly edits: readonly { slot: number; item: Item }[];
	readonly keys: readonly number[];
}

export interface Workload {
	readonly world: Pick<ECSpresso, 'initialize' | 'dispose' | 'update' | 'enableDiagnostics' | 'diagnosticsFrame'>;
	step(frame: Frame): readonly number[];
}

// Reuse the output buffer. Callers inspecting more than one frame must copy it.
export function workload<W extends Workload['world']>(
	world: W,
	output: number[],
	prepare: (frame: Frame) => void,
) {
	return {
		world,
		step(frame: Frame) {
			prepare(frame);
			world.update(0);
			return output;
		},
	};
}
