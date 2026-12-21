const reactiveQueryRefBrand: unique symbol = Symbol('ReactiveQueryRef');
const reactiveQueryRefs = new WeakSet<object>();

/** Opaque identity for one reactive query per world. */
export interface ReactiveQueryRef {
	readonly [reactiveQueryRefBrand]: true;
	/** Diagnostic name only. Separate references with the same name are independent. */
	readonly name: string;
}

/** Use the same immutable reference to register and remove a reactive query. */
export function defineReactiveQueryRef(name: string): ReactiveQueryRef {
	if (typeof name !== 'string') throw new TypeError('Expected a string reactive query name.');
	const ref = Object.freeze({ [reactiveQueryRefBrand]: true as const, name });
	reactiveQueryRefs.add(ref);
	return ref;
}

/** @internal Reject copies and other reference kinds at untyped boundaries. */
export function assertReactiveQueryRef(value: unknown): asserts value is ReactiveQueryRef {
	if (typeof value === 'object' && value !== null && reactiveQueryRefs.has(value)) return;
	throw new TypeError('Expected a reactive query reference created by defineReactiveQueryRef().');
}
