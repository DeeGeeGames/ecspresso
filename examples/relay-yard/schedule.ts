import { definePlugin } from 'ecspresso';
import { initialYard, step, type Launch, type ScanResult, type Cart, type Command, type Signal, type Yard } from './yard';

export const interval = 0.5;

export function schedule(
	command: (tick: number) => Command,
	emit: (signal: Signal) => void,
	observe?: (yard: Yard) => void,
) {
	return definePlugin('relay')
		.withResourceTypes<{ yard: Yard }>()
		.withComponentTypes<{ cartView: Cart }>()
		.withLabels('dispatch')
		.install(world => {
			world.addResource('yard', initialYard());
			world.addSystem('dispatch').inPhase('fixedUpdate')
				.withResources(['yard'])
				.setProcess(({ resources: { yard } }) => {
					step(yard, command(yard.tick), emit);
					observe?.(yard);
				});
		});
}

// Join by simulation tick, before drawing. Keep the latest complete beam
// through zero-step frames and replace it on a miss as well as a hit.
export function receiver() {
	let pending: Launch | undefined;
	let beam: (ScanResult & Pick<Launch, 'from'>) | undefined;
	return {
		get beam() { return beam; },
		emit(signal: Signal) {
			if (signal.kind === 'launch') {
				pending = signal;
				return;
			}
			if (pending?.tick !== signal.tick) throw new Error('Unmatched scanner return');
			beam = { from: pending.from, ...signal };
			pending = undefined;
		},
	};
}
