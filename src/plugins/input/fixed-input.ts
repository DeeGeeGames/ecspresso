import type { ActionState, PointerTransition } from './input';
import type { Vector2D } from 'ecspresso';

export type InputTransition<A extends string = string> =
	| PointerTransition
	| { readonly type: 'activated' | 'deactivated'; readonly action: A };

/** Reused for one player. Read only during an eligible fixed update. */
export interface FixedInput<A extends string = string> extends ActionState<A> {
	readonly step: number;
	readonly transitions: readonly InputTransition<A>[];
	readonly dropped: number;
}

/** The fixed view returned by the input plugin. */
export interface SampledFixedInput<A extends string = string> extends FixedInput<A> {
	/** Relative mouse movement since this map's previous eligible step. */
	readonly mouseMovement: Readonly<Vector2D>;
}

const CAPACITY = 256;

/** Each action map has an independent journal and read cursor. */
export function createStepBuffer<A extends string>() {
	const pending: InputTransition<A>[] = [];
	const transitions: InputTransition<A>[] = [];
	const observed = new Set<A>();
	const active = new Set<A>();
	const activated = new Set<A>();
	const deactivated = new Set<A>();
	const mouseMovement = { x: 0, y: 0 };
	let pendingX = 0;
	let pendingY = 0;
	let step = -1;
	let overflow = 0;
	let dropped = 0;

	const view: SampledFixedInput<A> = {
		transitions,
		mouseMovement,
		get step() { return step; },
		get dropped() { return dropped; },
		isActive: action => active.has(action),
		justActivated: action => activated.has(action),
		justDeactivated: action => deactivated.has(action),
	};

	function record(transition: InputTransition<A>) {
		if (pending.length === CAPACITY) {
			pending.shift();
			overflow++;
		}
		pending.push(transition);
	}

	function observe(action: A, held: boolean, cancelled = false, rebase = false) {
		if (observed.has(action) === held) return;
		if (held) observed.add(action);
		else observed.delete(action);
		if (rebase) return;

		// A cancellation before delivery retracts only the current press.
		// Earlier completed taps and other contacts survive independently.
		if (cancelled && !held) {
			const index = pending.findLastIndex(t => t.type === 'activated' && t.action === action);
			if (index >= 0) {
				pending.splice(index, 1);
				return;
			}
		}
		record({ type: held ? 'activated' : 'deactivated', action });
	}

	function addMovement({ x, y }: Readonly<Vector2D>) {
		pendingX += x;
		pendingY += y;
	}

	function clearMovement() {
		pendingX = pendingY = mouseMovement.x = mouseMovement.y = 0;
	}

	function read(index: number) {
		if (step === index) return view;
		step = index;
		mouseMovement.x = pendingX;
		mouseMovement.y = pendingY;
		pendingX = pendingY = 0;
		dropped = overflow;
		overflow = 0;
		active.clear();
		for (const action of observed) active.add(action);
		activated.clear();
		deactivated.clear();
		transitions.length = 0;
		for (const transition of pending) {
			transitions.push(transition);
			if (transition.type === 'activated') activated.add(transition.action);
			if (transition.type === 'deactivated') deactivated.add(transition.action);
		}
		pending.length = 0;
		return view;
	}

	function reset() {
		step = -1;
		clearMovement();
		dropped = overflow = 0;
		pending.length = transitions.length = 0;
		observed.clear();
		active.clear();
		activated.clear();
		deactivated.clear();
	}

	return { read, observe, record, addMovement, clearMovement, reset };
}
