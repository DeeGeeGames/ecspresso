const groupBrand: unique symbol = Symbol('SystemGroupRef');
const groups = new WeakSet<object>();

/** Shared activation gate for one or more systems. Each world tracks its own enabled state. */
export interface SystemGroupRef {
	readonly [groupBrand]: true;
	/** Display name for diagnostics. Equal names do not link separate gates. */
	readonly name: string;
}

/** Pass the same value to plugin options, inGroup and the world's group controls. */
export function defineSystemGroupRef(name: string): SystemGroupRef {
	if (typeof name !== 'string') throw new TypeError('Expected a string system group name.');
	const ref = Object.freeze({ [groupBrand]: true as const, name });
	groups.add(ref);
	return ref;
}

/** @internal Validate group keys before registration or changing a gate. */
export function assertSystemGroup(value: unknown): asserts value is string | SystemGroupRef {
	if (typeof value === 'string' || (typeof value === 'object' && value !== null && groups.has(value))) return;
	throw new TypeError('Expected a group name or a reference created by defineSystemGroupRef().');
}

/** A string group name or a shared identity used by plugin options and group controls. */
export type SystemGroup = string | SystemGroupRef;
