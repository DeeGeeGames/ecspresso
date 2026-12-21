import type ECSpresso from "./ecspresso";
import type { NewSystemBuilder } from './system-builder';
import type { SystemGroup } from './system-group-ref';
import type { SystemRef } from './system-ref';
import type {
	AnyECSpresso,
	ConfigOf,
	EmptyConfig,
	WorldConfig,
} from './type-utils';
import type { SystemPhase } from './types';

/**
 * Defaults applied to every system created through a plugin installation or
 * a system registration scope. Registration scopes snapshot these values;
 * per-system builder calls override them.
 */
export interface SystemDefaults<
	Cfg extends WorldConfig = EmptyConfig,
> {
	inScreens?: ReadonlyArray<keyof Cfg['screens'] & string>;
	excludeScreens?: ReadonlyArray<keyof Cfg['screens'] & string>;
	phase?: SystemPhase;
	priority?: number;
}

/**
 * Narrow capability for application modules that only register systems.
 */
export interface SystemRegistrar<
	Cfg extends WorldConfig = EmptyConfig,
	Labels extends string = string,
	Groups extends SystemGroup = string,
	World extends ECSpresso<Cfg> = ECSpresso<Cfg>,
> {
	addSystem(label: Labels | SystemRef): NewSystemBuilder<Cfg, World, Groups>;
}

/**
 * Extract a system registrar with the complete configuration of a built world.
 */
export type SystemRegistrarOf<W extends AnyECSpresso> =
	W extends { addSystem: unknown } ? Pick<W, 'addSystem'> : SystemRegistrar<ConfigOf<W>>;
