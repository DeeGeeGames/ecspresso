import type { ActionBinding, ActionMap } from './input';

type Device = keyof ActionBinding;
type Control<D extends Device = Device> = NonNullable<ActionBinding[D]>[number];

/** Replace one binding in a single context. Other slots and device lists are preserved. */
export type BindingEdit<A extends string = string> = {
	action: A;
	/** Zero-based position in the selected binding list. Default: 0. */
	index?: number;
	/** Default: reject. A swap requires a unique owner on each side. */
	onConflict?: 'reject' | 'swap' | 'share';
} & {
	[D in Device]: { device: D; allowed: readonly Control<D>[]; value: Control<D> }
}[Device];

export interface BindingEditResult<A extends string = string> {
	readonly status: 'applied' | 'unchanged' | 'unsupported' | 'conflict' | 'ambiguous';
	readonly map: ActionMap<A>;
	/** Other slots already using the requested control, in map and list order. */
	readonly conflicts: readonly { action: A; index: number }[];
}

/** Restore one device list across an existing map. Other devices stay untouched. */
export type BindingRestore = {
	/** An unknown value with the shape of a saved action map. */
	saved: unknown;
	/** Accept repeated assignments to the same control. Default: false. */
	allowShared?: boolean;
} & {
	[D in Device]: { device: D; allowed: readonly Control<D>[] }
}[Device];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Different thresholds on the same half-axis still refer to the same control.
// An allowed assignment also fixes the exact threshold used by an action.
function matches(control: Control, candidate: unknown, checkThreshold = true): boolean {
	if (typeof control !== 'object') return control === candidate;
	if (!isRecord(candidate) || control.pad !== candidate['pad']) return false;
	if ('button' in control) return !('axis' in candidate) && control.button === candidate['button'];
	return !('button' in candidate) && control.axis === candidate['axis']
		&& control.direction === candidate['direction']
		&& (!checkThreshold || control.threshold === candidate['threshold']);
}

function assignments<A extends string>(map: ActionMap<A>, device: Device, control: Control) {
	const slots: { action: A; index: number }[] = [];
	for (const action in map) {
		if (!Object.hasOwn(map, action)) continue;
		map[action][device]?.forEach((value, index) => {
			if (matches(control, value, false)) slots.push({ action, index });
		});
	}
	return slots;
}

/** Edit a draft without mutating the original. Pass an accepted map to setActionMap. */
export function rebindAction<A extends string>(
	map: ActionMap<A>, edit: BindingEdit<NoInfer<A>>,
): BindingEditResult<A> {
	const { action, index = 0, device, allowed, onConflict = 'reject' } = edit;
	const current = Object.hasOwn(map, action) ? map[action][device]?.[index] : undefined;
	const next = allowed.find(control => matches(control, edit.value));
	if (next === undefined || current === undefined || !allowed.some(control => matches(control, current))) {
		return { status: 'unsupported', map, conflicts: [] };
	}
	const conflicts = assignments(map, device, next).filter(slot => slot.action !== action || slot.index !== index);
	if (matches(current, next)) return { status: 'unchanged', map, conflicts };
	const conflict = conflicts[0];
	if (conflict && onConflict === 'reject') return { status: 'conflict', map, conflicts };

	const draft = { ...map };
	function replace(name: A, slot: number, control: Control) {
		const binding = draft[name];
		const list = binding[device]?.map((value, i) => i === slot ? control : value);
		draft[name] = { ...binding, [device]: list };
	}

	if (conflict && onConflict === 'swap') {
		if (conflicts.length !== 1 || assignments(map, device, current).length !== 1) {
			return { status: 'ambiguous', map, conflicts };
		}
		const old = map[conflict.action][device]?.[conflict.index];
		if (!allowed.some(control => matches(control, old))) return { status: 'unsupported', map, conflicts };
		replace(conflict.action, conflict.index, current);
	}
	replace(action, index, next);
	return { status: 'applied', map: draft, conflicts };
}

/**
 * Restore an entire device list or keep the supplied defaults on any invalid
 * editable slot. Only canonical controls from the allowlist enter the result.
 */
export function restoreActionBindings<A extends string>(
	defaults: ActionMap<A>, options: BindingRestore,
): ActionMap<A> {
	const { device, allowed, saved, allowShared } = options;
	if (!isRecord(saved)) return defaults;
	const draft = { ...defaults };
	const used: Control[] = [];
	for (const action in defaults) {
		if (!Object.hasOwn(defaults, action)) continue;
		const list = defaults[action][device];
		if (!list?.length) continue;
		const item = Object.hasOwn(saved, action) ? saved[action] : undefined;
		const raw = isRecord(item) && Object.hasOwn(item, device) ? item[device] : undefined;
		const values: readonly unknown[] | undefined = Array.isArray(raw) ? raw : undefined;
		const restored: Control[] = [];
		for (const [index, original] of list.entries()) {
			const editable = allowed.some(control => matches(control, original));
			if (editable && values?.length !== list.length) return defaults;
			const next = editable ? allowed.find(control => matches(control, values?.[index])) : original;
			if (next === undefined || (!allowShared && used.some(control => matches(control, next, false)))) {
				return defaults;
			}
			used.push(next);
			restored.push(next);
		}
		draft[action] = { ...defaults[action], [device]: restored };
	}
	return draft;
}
