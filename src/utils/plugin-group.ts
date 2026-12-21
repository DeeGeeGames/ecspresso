import type { SystemGroupRef } from '../system-group-ref';

// A reference can be passed even when earlier type arguments (such as timer
// slots) are supplied and TypeScript chooses the default for the group.
export type GroupOption<Name extends string = string> = Name | SystemGroupRef | undefined;
export type SelectedGroup<G extends GroupOption, Default extends string> =
	NonNullable<G> | (undefined extends G ? Default : never);

// Require the runtime value when a factory explicitly advertises a custom group.
// Keep the options in the first tuple for inference even with a generic group.
type GroupSelection<G extends GroupOption, Default extends string> =
	Default extends SelectedGroup<G, Default> ? unknown : [options: { systemGroup: G }];

export type GroupOptions<Options, G extends GroupOption, Default extends string> =
	[options?: Options & { systemGroup?: G }] & GroupSelection<G, Default>;

export type RequiredGroupOptions<Options, G extends GroupOption, Default extends string> =
	[options: Options & { systemGroup?: G }] & GroupSelection<G, Default>;

// An optional secondary group has no fallback to register.
type CollisionSelection<C extends GroupOption> =
	undefined extends C ? unknown : [Extract<C, string>] extends [never] ? unknown : [options: { collisionSystemGroup: C }];

export type CollisionGroupOptions<Options, G extends GroupOption, Default extends string, C extends GroupOption> =
	GroupOptions<Options & { collisionSystemGroup?: C }, G, Default>
	& CollisionSelection<C>;

type Choice<G extends GroupOption, Default extends string> = [
	fallback: Default,
	args: GroupOptions<unknown, G, Default>,
];

// The fallback is selected when the option is omitted or explicitly undefined.
// GroupSelection requires G to include the default or allow undefined in both cases.
function usesDefault<G extends GroupOption, Default extends string>(
	choice: Choice<G, Default>,
): choice is Choice<G, Default> & [SelectedGroup<G, Default>, unknown] {
	return choice[1][0]?.systemGroup === undefined;
}

/** Resolve once for both the plugin declaration and its system registrations. */
export function systemGroupFor<G extends GroupOption, Default extends string>(
	...choice: Choice<G, Default>
): SelectedGroup<G, Default> {
	if (usesDefault(choice)) return choice[0];
	const group = choice[1][0]?.systemGroup;
	if (group === undefined) throw new TypeError('Missing system group.');
	return group;
}
