import { firstHit3D } from 'ecspresso/plugins/physics/collision3D';

export const bays = 16;
const scanner = { x: 0, y: 1.5, z: 0 };
export const order = ['A', 'B', 'C'] as const;
export type Cart = typeof order[number];

export function position(bay: number) {
	const angle = 2 * Math.PI * bay / bays;
	return { x: 4 * Math.sin(angle), y: 0.55, z: 4 * Math.cos(angle) };
}

export function initialYard() {
	return { tick: 0, slots: { A: 1, B: 0, C: bays - 1 }, scans: 0 };
}

export type Yard = ReturnType<typeof initialYard>;
export type Command = 'hold' | 'advance';
export interface Launch {
	kind: 'launch';
	tick: number;
	from: typeof scanner;
}
export interface ScanResult {
	kind: 'return';
	tick: number;
	to: typeof scanner;
	cart: Cart | undefined;
}
export type Signal = Launch | ScanResult;

// Decide and move together. B can use A's old bay immediately, then C can use B's.
export function step(yard: Yard, command: Command, emit: (signal: Signal) => void) {
	const { slots } = yard;
	for (const cart of order) {
		if (cart === 'A' && command === 'hold') continue;
		const next = (slots[cart] + 1) % bays;
		if (!order.some(other => slots[other] === next)) slots[cart] = next;
	}

	const tick = ++yard.tick;
	const aim = position(Math.floor(tick / 2) + 1);
	emit({ kind: 'launch', tick, from: scanner });
	const hit = firstHit3D({ from: scanner, to: aim }, order.map(id => ({
		id, position: position(slots[id]), shape: { radius: 0.53 },
	})));
	if (hit) yard.scans++;
	emit({ kind: 'return', tick, to: hit?.point ?? aim, cart: hit?.id });
}
