import type ECSpresso from './ecspresso';
import type { SystemPhase } from './types';
import type { SystemRef } from './system-ref';
import type { SystemGroup } from './system-group-ref';
import type { NewSystemBuilder } from './system-builder';
import type { SystemRegistrar, SystemDefaults } from './system-registrar';
import type { CleanupControl } from './cleanup-control';
import type {
	WorldConfig,
	EmptyConfig,
	MergeConfigs,
	WithComponents,
	WithEvents,
	WithResources,
	WithAssets,
	WithScreens,
} from './type-utils';

/**
 * Registrar passed as the second argument to a plugin's `install` function.
 * Each registered disposer runs (in reverse order) when the plugin is
 * uninstalled via `world.uninstallPlugin(id)` or when `world.dispose()` is called.
 * Disposers may return promises; world disposal awaits them. The supplied
 * cleanup control can request world disposal without making the callback wait
 * on the external teardown barrier that includes that callback.
 */
export type PluginCleanup =
	| ((cleanup: CleanupControl) => void)
	| ((cleanup: CleanupControl) => Promise<void>);
export type PluginCleanupRegistrar = (fn: PluginCleanup) => void;

type NamesOrString<T extends SystemGroup> = T | ([T] extends [never] ? string : never);

/** Within an installer, declared name sets also check the registrations they describe. */
interface InstallerWorld<Cfg extends WorldConfig, L extends string, G extends SystemGroup, Q extends string>
	extends ECSpresso<Cfg, L, Extract<G, string>, string, Q> {
	addSystem(label: L | SystemRef): NewSystemBuilder<Cfg, this, G>;
	systemScope(defaults: SystemDefaults<Cfg>): SystemRegistrar<Cfg, L, G, this>;
}

/**
 * Plugin interface for ECSpresso. A plugin is a plain object with an `install`
 * function that configures a world directly, plus phantom properties for
 * compile-time type extraction. Allocate mutable runtime state inside `install`
 * so the same plugin object can be reused across independent worlds. Factory
 * closures should retain configuration rather than installation-owned state.
 *
 * @typeParam Cfg - The WorldConfig this plugin provides (components, events, resources, etc.)
 * @typeParam Requires - The WorldConfig this plugin requires from other plugins
 */
export interface Plugin<
	Cfg extends WorldConfig = EmptyConfig,
	Requires extends WorldConfig = EmptyConfig,
	Labels extends string = never,
	Groups extends string = never,
	AssetGroupNames extends string = never,
	ReactiveQueryNames extends string = never,
> {
	readonly id: string;
	/** Runtime providers that must stay installed for this plugin. */
	readonly dependencies?: readonly string[];
	readonly install: (world: InstallerWorld<
		MergeConfigs<Cfg, Requires>, NamesOrString<Labels>, NamesOrString<Groups>, NamesOrString<ReactiveQueryNames>
	>, onCleanup: PluginCleanupRegistrar) => void;
	/**
	 * Default system configuration applied to every `world.addSystem(...)` call
	 * made inside the plugin's install function. Explicit per-system calls
	 * override. Set via `PluginBuilder.setSystemDefaults(...)`.
	 */
	readonly systemDefaults?: SystemDefaults<MergeConfigs<Cfg, Requires>>;
	// Phantom type for structural extraction (never set at runtime)
	readonly _cfg?: Cfg;
	readonly _requires?: Requires;
	// Phantom types for positional extraction (never set at runtime)
	readonly _labels?: Labels;
	readonly _groups?: Groups;
	readonly _assetGroupNames?: AssetGroupNames;
	readonly _reactiveQueryNames?: ReactiveQueryNames;
}

/**
 * Common configuration options shared by most plugins.
 * Plugin-specific options interfaces extend this with additional fields.
 */
export interface BasePluginOptions<G extends SystemGroup | undefined = SystemGroup> {
	/** System group name or shared reference for this plugin’s systems */
	systemGroup?: G | undefined;
	/** Priority for the plugin's primary system (default varies per plugin) */
	priority?: number;
	/** Execution phase for the plugin's primary system */
	phase?: SystemPhase;
}

/**
 * Fluent builder for defining plugins. Mirrors `ECSpressoBuilder`'s
 * type-accumulator pattern: each `.withXxx<T>()` call threads `T` into the
 * appropriate WorldConfig slot at the type level. Name declarations infer
 * string unions from the values reused during installation.
 *
 * Terminal call is `.install(fn)` which returns the finalized `Plugin<...>`.
 *
 * @example
 * ```typescript
 * const myPlugin = definePlugin('my-plugin')
 *   .withComponentTypes<MyComponents>()
 *   .withEventTypes<MyEvents>()
 *   .withResourceTypes<MyResources>()
 *   .install((world) => {
 *     world.addSystem('foo').setProcess(() => {});
 *   });
 * ```
 */
export class PluginBuilder<
	Cfg extends WorldConfig = EmptyConfig,
	Requires extends WorldConfig = EmptyConfig,
	Labels extends string = never,
	Groups extends SystemGroup = never,
	AssetGroupNames extends string = never,
	ReactiveQueryNames extends string = never,
> {
	constructor(private readonly _id: string) {}

	private _dependencies: readonly string[] = [];
	private _systemDefaults?: SystemDefaults<MergeConfigs<Cfg, Requires>>;

	/**
	 * Set defaults applied to every system created via `world.addSystem(...)`
	 * inside this plugin's install function. Calling again replaces the
	 * previous defaults wholesale (not merge). Per-system builder calls
	 * override defaults.
	 */
	setSystemDefaults(
		defaults: SystemDefaults<MergeConfigs<Cfg, Requires>>,
	): this {
		this._systemDefaults = defaults;
		return this;
	}

	/**
	 * Declare component types this plugin provides.
	 * Pure type-level operation with no runtime cost.
	 */
	withComponentTypes<T extends Record<string, any>>(): PluginBuilder<
		WithComponents<Cfg, T>,
		Requires,
		Labels,
		Groups,
		AssetGroupNames,
		ReactiveQueryNames
	> {
		return this as unknown as PluginBuilder<
			WithComponents<Cfg, T>,
			Requires,
			Labels,
			Groups,
			AssetGroupNames,
			ReactiveQueryNames
		>;
	}

	/**
	 * Declare event types this plugin provides.
	 * Pure type-level operation with no runtime cost.
	 */
	withEventTypes<T extends Record<string, any>>(): PluginBuilder<
		WithEvents<Cfg, T>,
		Requires,
		Labels,
		Groups,
		AssetGroupNames,
		ReactiveQueryNames
	> {
		return this as unknown as PluginBuilder<
			WithEvents<Cfg, T>,
			Requires,
			Labels,
			Groups,
			AssetGroupNames,
			ReactiveQueryNames
		>;
	}

	/**
	 * Declare resource types this plugin provides.
	 * Pure type-level operation with no runtime cost.
	 */
	withResourceTypes<T extends Record<string, any>>(): PluginBuilder<
		WithResources<Cfg, T>,
		Requires,
		Labels,
		Groups,
		AssetGroupNames,
		ReactiveQueryNames
	> {
		return this as unknown as PluginBuilder<
			WithResources<Cfg, T>,
			Requires,
			Labels,
			Groups,
			AssetGroupNames,
			ReactiveQueryNames
		>;
	}

	/**
	 * Declare asset types this plugin provides.
	 * Pure type-level operation with no runtime cost.
	 */
	withAssetTypes<T extends Record<string, unknown>>(): PluginBuilder<
		WithAssets<Cfg, T>,
		Requires,
		Labels,
		Groups,
		AssetGroupNames,
		ReactiveQueryNames
	> {
		return this as unknown as PluginBuilder<
			WithAssets<Cfg, T>,
			Requires,
			Labels,
			Groups,
			AssetGroupNames,
			ReactiveQueryNames
		>;
	}

	/**
	 * Declare screen types this plugin provides.
	 * Pure type-level operation with no runtime cost.
	 */
	withScreenTypes<T extends Record<string, any>>(): PluginBuilder<
		WithScreens<Cfg, T>,
		Requires,
		Labels,
		Groups,
		AssetGroupNames,
		ReactiveQueryNames
	> {
		return this as unknown as PluginBuilder<
			WithScreens<Cfg, T>,
			Requires,
			Labels,
			Groups,
			AssetGroupNames,
			ReactiveQueryNames
		>;
	}

	/** Use the same system labels here and in the installer for checked string controls. */
	withLabels<L extends string = never>(..._labels: readonly L[]): PluginBuilder<
		Cfg,
		Requires,
		Labels | L,
		Groups,
		AssetGroupNames,
		ReactiveQueryNames
	> {
		return this;
	}

	/** Use the same group names here and in the installer for checked string controls. */
	withGroups<
		G extends SystemGroup = never,
		const Values extends readonly (SystemGroup | undefined)[] = readonly G[],
	>(..._groups: Values): PluginBuilder<
		Cfg,
		Requires,
		Labels,
		Groups | NonNullable<Values[number]>,
		AssetGroupNames,
		ReactiveQueryNames
	> {
		return this;
	}

	/**
	 * Declare asset group names this plugin uses.
	 * Pure type-level operation with no runtime cost.
	 */
	withAssetGroupNames<N extends string>(): PluginBuilder<
		Cfg,
		Requires,
		Labels,
		Groups,
		AssetGroupNames | N,
		ReactiveQueryNames
	> {
		return this as unknown as PluginBuilder<
			Cfg,
			Requires,
			Labels,
			Groups,
			AssetGroupNames | N,
			ReactiveQueryNames
		>;
	}

	/** Use the same reactive query names here and in the installer for checked string controls. */
	withReactiveQueryNames<N extends string = never>(..._names: readonly N[]): PluginBuilder<
		Cfg,
		Requires,
		Labels,
		Groups,
		AssetGroupNames,
		ReactiveQueryNames | N
	> {
		return this;
	}

	/**
	 * Declare dependencies this plugin requires from other plugins.
	 * Accepts a pre-built `WorldConfig` type (typically a named alias like
	 * `TransformWorldConfig`). The install callback will see these types
	 * merged into its world parameter. Since that world is writable, required
	 * overlapping values must be mutually compatible with the installed world.
	 * Optional plugin IDs also establish runtime removal constraints.
	 */
	requires<R extends WorldConfig = EmptyConfig>(...dependencies: string[]): PluginBuilder<
		Cfg,
		R,
		Labels,
		Groups,
		AssetGroupNames,
		ReactiveQueryNames
	> {
		this._dependencies = dependencies;
		return this as unknown as PluginBuilder<
			Cfg,
			R,
			Labels,
			Groups,
			AssetGroupNames,
			ReactiveQueryNames
		>;
	}

	/**
	 * Terminal method. Provide the install function and receive the finalized
	 * `Plugin<...>` object. The install function receives a world typed as
	 * `ECSpresso<MergeConfigs<Cfg, Requires>>` — meaning it can use both the
	 * types this plugin provides and the types it declared via `.requires<>()`.
	 * NoInfer keeps a surrounding withPlugin call from widening inferred groups.
	 */
	install(
		install: (world: InstallerWorld<
			MergeConfigs<Cfg, Requires>, NamesOrString<Labels>, NamesOrString<Groups>, NamesOrString<ReactiveQueryNames>
		>, onCleanup: PluginCleanupRegistrar) => void
	): Plugin<Cfg, Requires, Labels, NoInfer<Extract<Groups, string>>, AssetGroupNames, ReactiveQueryNames> {
		return {
			id: this._id,
			...(this._dependencies.length ? { dependencies: this._dependencies } : {}),
			install,
			...(this._systemDefaults ? { systemDefaults: this._systemDefaults } : {}),
		};
	}
}

/**
 * Entry point for the fluent plugin builder. Pass the plugin id and chain
 * type-accumulator methods, terminating with `.install(fn)`.
 *
 * @example
 * ```typescript
 * const myPlugin = definePlugin('my-plugin')
 *   .withComponentTypes<MyComponents>()
 *   .withResourceTypes<MyResources>()
 *   .install((world) => { ... });
 * ```
 */
export function definePlugin(id: string): PluginBuilder {
	return new PluginBuilder(id);
}
