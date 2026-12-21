/** Numeric sources are pointer IDs. Strings are application-owned identifiers. */
export type InputSource = string | number;

export interface VirtualInput<A extends string = string> {
	press(source: InputSource, action: A): void;
	release(source: InputSource, action: A): void;
	/** Finite signed value in [-1, 1]. Zero releases this contribution. */
	set(source: InputSource, action: A, value: number): void;
	/** Cancel a source, retracting undelivered presses it alone still holds. */
	clear(source: InputSource): void;
	/** Current contribution from one source, or the strongest virtual contribution. */
	value(action: A, source?: InputSource): number;
}

export function createVirtualInput<A extends string>(
	isCurrent: () => boolean,
	changed: (action: A, cancelled: boolean) => void,
) {
	const contributions = new Map<A, Map<InputSource, number>>();

	function set(source: InputSource, action: A, value: number) {
		if (!Number.isFinite(value) || Math.abs(value) > 1) throw new RangeError('Expected a finite input in [-1, 1]');
		if (!isCurrent()) return;
		const existing = contributions.get(action);
		if (value === 0) {
			if (!existing?.delete(source)) return;
			if (existing.size === 0) {
				contributions.delete(action);
				changed(action, false);
			}
			return;
		}
		if (existing) {
			existing.set(source, value);
			return;
		}
		contributions.set(action, new Map([[source, value]]));
		changed(action, false);
	}

	function remove(source: InputSource, cancelled: boolean) {
		for (const [action, sources] of contributions) {
			if (!sources.delete(source) || sources.size) continue;
			contributions.delete(action);
			changed(action, cancelled);
		}
	}

	function value(action: A, source?: InputSource) {
		const sources = contributions.get(action);
		if (!sources) return 0;
		if (source !== undefined) return sources.get(source) ?? 0;
		let result = 0;
		for (const candidate of sources.values()) {
			if (Math.abs(candidate) > Math.abs(result)) result = candidate;
		}
		return result;
	}

	const api: VirtualInput<A> = {
		press: (source, action) => set(source, action, 1),
		release: (source, action) => set(source, action, 0),
		set,
		clear: source => remove(source, true),
		value,
	};

	return { api, contributions, remove, reset: () => contributions.clear() };
}
