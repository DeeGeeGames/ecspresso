import { assertSystemGroup, type SystemGroup, type SystemGroupRef } from './system-group-ref';
import type ECSpresso from "./ecspresso";
import type { SystemDefaults } from "./system-registrar";
import type { QueryResultEntity, QueryDefinition, System, SystemPhase } from "./types";
import type { WorldConfig, EmptyConfig } from "./type-utils";
import type { CleanupControl } from "./cleanup-control";
import { assertSystemRef, type SystemRef } from './system-ref';

const PROCESS_EACH_QUERY = '__each' as const;
// Registration metadata belongs to the builder's copy, never the caller's reusable definition.
const perEntityQueries = new WeakSet<object>();
export function isProcessEachQuery(query: object): boolean {
	return perEntityQueries.has(query);
}
type ProcessEachKey = typeof PROCESS_EACH_QUERY;

// Event handlers run on the application world. Keep its checked controls without
// requiring the application to have installer-only registration restrictions.
type CallbackWorld<Cfg extends WorldConfig, W extends ECSpresso<Cfg>> = ECSpresso<
	Cfg,
	Extract<Parameters<W['removeSystem']>[0], string>,
	Extract<Parameters<W['disableSystemGroup']>[0], string>,
	Extract<Parameters<W['loadAssetGroup']>[0], string>,
	Extract<Parameters<W['removeReactiveQuery']>[0], string>
>;

/** A new registration has no queries, resources or group memberships yet. */
export type NewSystemBuilder<Cfg extends WorldConfig, World extends ECSpresso<Cfg>, Groups extends SystemGroup = string> =
	SystemBuilder<Cfg, {}, string, never, never, {}, Groups, World>;

/**
 * Builder class for creating type-safe ECS Systems with proper query inference.
 * Systems are automatically registered with their ECSpresso instance when
 * finalized (at the start of initialize() or update()).
 */
export class SystemBuilder<
	Cfg extends WorldConfig = EmptyConfig,
	Queries extends Record<string, QueryDefinition<Cfg['components']>> = {},
	Label extends string = string,
	SysGroups extends string = never,
	ResourceKeys extends keyof Cfg['resources'] = never,
	Singletons extends Record<string, QueryDefinition<Cfg['components']>> = {},
	AllowedGroups extends SystemGroup = string,
	World extends ECSpresso<Cfg> = ECSpresso<Cfg>,
> {
	private queries: Queries = {} as Queries;
	private singletons: Singletons = {} as Singletons;
	private processFunction?: InternalProcessFunction<Cfg, Queries, Singletons>;
	private detachFunction?: SystemDetachFn<Cfg, World>;
	private initializeFunction?: SystemLifecycleFn<Cfg, World>;
	private eventHandlers?: {
		[EventName in keyof Cfg['events']]?: (ctx: {
			data: Cfg['events'][EventName];
			ecs: CallbackWorld<Cfg, World>;
		}) => void;
	};
	private _priority = 0;
	private _phase: SystemPhase = 'update';
	private _ref?: SystemRef;
	private _before: readonly SystemRef[] = [];
	private _after: readonly SystemRef[] = [];
	private _groups: string[] = [];
	private _groupRefs?: SystemGroupRef[];
	private _inScreens?: ReadonlyArray<keyof Cfg['screens'] & string>;
	private _excludeScreens?: ReadonlyArray<keyof Cfg['screens'] & string>;
	private _requiredAssets?: ReadonlyArray<keyof Cfg['assets'] & string>;
	private _runWhenEmpty = false;
	private _entityEnterHandlers: Record<string, (ctx: { entity: any; ecs: any }) => void> = {};
	private _resourceKeys?: ReadonlyArray<keyof Cfg['resources'] & string>;

	constructor(private _label: string, defaults?: SystemDefaults<Cfg>) {
		if (defaults) {
			if (defaults.phase !== undefined) this._phase = defaults.phase;
			if (defaults.priority !== undefined) this._priority = defaults.priority;
			if (defaults.inScreens !== undefined) this._inScreens = [...defaults.inScreens];
			if (defaults.excludeScreens !== undefined) this._excludeScreens = [...defaults.excludeScreens];
		}
	}

	get label() {
		return this._label;
	}

	/**
	 * Create a system object with all configured properties.
	 * @internal Used by ECSpresso to finalize and register the system
	 */
	_createSystemObject(): System<Cfg, any, any> {
		const system: System<Cfg, any, any> = {
			label: this._label,
			entityQueries: this.queries,
			priority: this._priority,
			phase: this._phase,
			ref: this._ref,
			before: this._before,
			after: this._after,
		};

		if (this._resourceKeys) system._resourceKeys = this._resourceKeys;

		if (Object.keys(this.singletons).length > 0) {
			system.entitySingletons = this.singletons as Record<string, QueryDefinition<Cfg['components']>>;
		}

		if (this.processFunction) {
			system.process = this.processFunction;
		}

		if (this.detachFunction) {
			system.onDetach = this.detachFunction;
		}

		if (this.initializeFunction) {
			system.onInitialize = this.initializeFunction;
		}

		if (this.eventHandlers) {
			system.eventHandlers = this.eventHandlers;
		}

		if (this._groups.length > 0) {
			system.groups = [...this._groups];
		}

		if (this._groupRefs) system.groupRefs = [...this._groupRefs];

		if (this._inScreens) {
			system.inScreens = this._inScreens;
		}

		if (this._excludeScreens) {
			system.excludeScreens = this._excludeScreens;
		}

		if (this._requiredAssets) {
			system.requiredAssets = this._requiredAssets;
		}

		if (this._runWhenEmpty) {
			system.runWhenEmpty = true;
		}

		if (Object.keys(this._entityEnterHandlers).length > 0) {
			system.onEntityEnter = { ...this._entityEnterHandlers };
		}

		return system;
	}

	/**
	 * Set priority among systems eligible under explicit ordering constraints.
	 * Higher values run first; registration order breaks equal-priority ties.
	 * @param priority The priority value (default: 0)
	 * @returns This SystemBuilder instance for method chaining
	 */
	setPriority(priority: number): this {
		this._priority = priority;
		return this;
	}

	/** Bind one public scheduling reference. Binding the token twice in a world is invalid. */
	withRef(ref: SystemRef): this {
		assertSystemRef(ref);
		if (this._ref && this._ref !== ref) throw new Error(`System "${this._label}" already has a scheduling reference.`);
		this._ref = ref;
		return this;
	}

	/** Run before these processing systems, subject to fixed phase order. Calls accumulate. */
	before(...refs: readonly SystemRef[]): this {
		refs.forEach(assertSystemRef);
		this._before = [...this._before, ...refs];
		return this;
	}

	/** Run after these processing systems. Ordering does not flush commands or activate producers. */
	after(...refs: readonly SystemRef[]): this {
		refs.forEach(assertSystemRef);
		this._after = [...this._after, ...refs];
		return this;
	}

	/**
	 * Set the execution phase for this system.
	 * Systems are grouped by phase and executed in order:
	 * preUpdate -> fixedUpdate -> update -> postUpdate -> render
	 * @param phase The phase to assign this system to (default: 'update')
	 * @returns This SystemBuilder instance for method chaining
	 */
	inPhase(phase: SystemPhase): this {
		this._phase = phase;
		return this;
	}

	/**
	 * Add this system to a group. Systems can belong to multiple groups.
	 * When any group a system belongs to is disabled, the system will be skipped.
	 * @param groupName The name or shared reference of the group
	 * @returns This SystemBuilder instance for method chaining
	 */
	inGroup<G extends AllowedGroups | SystemGroupRef>(groupName: G): SystemBuilder<Cfg, Queries, Label, SysGroups | Extract<G, string>, ResourceKeys, Singletons, AllowedGroups, World> {
		assertSystemGroup(groupName);
		if (typeof groupName === 'string') {
			if (!this._groups.includes(groupName)) this._groups.push(groupName);
			return this;
		}
		const refs = this._groupRefs ??= [];
		if (!refs.includes(groupName)) refs.push(groupName);
		return this;
	}

	/**
	 * Restrict this system to only run in specified screens.
	 * System will be skipped during update() when the current screen
	 * is not in this list.
	 * @param screens Array of screen names where this system should run
	 * @returns This SystemBuilder instance for method chaining
	 */
	inScreens(screens: ReadonlyArray<keyof Cfg['screens'] & string>): this {
		this._inScreens = [...screens];
		return this;
	}

	/**
	 * Exclude this system from running in specified screens.
	 * System will be skipped during update() when the current screen
	 * is in this list.
	 * @param screens Array of screen names where this system should NOT run
	 * @returns This SystemBuilder instance for method chaining
	 */
	excludeScreens(screens: ReadonlyArray<keyof Cfg['screens'] & string>): this {
		this._excludeScreens = [...screens];
		return this;
	}

	/**
	 * Require specific assets to be loaded for this system to run.
	 * System will be skipped during update() if any required asset
	 * is not loaded.
	 * @param assets Array of asset keys that must be loaded
	 * @returns This SystemBuilder instance for method chaining
	 */
	requiresAssets(assets: ReadonlyArray<keyof Cfg['assets'] & string>): this {
		this._requiredAssets = [...assets];
		return this;
	}

	/**
	 * Allow this system to run even when all queries return zero entities.
	 * By default, systems with queries are skipped when no entities match.
	 */
	runWhenEmpty(): this {
		this._runWhenEmpty = true;
		return this;
	}

	/**
	 * Declare resource dependencies for this system. Resource values are resolved
	 * before each process call, while the containing object is reused every frame.
	 * The resolved resources are available as ctx.resources in setProcess.
	 * @param keys Array of resource keys to resolve
	 * @returns This SystemBuilder instance for method chaining
	 */
	withResources<RK extends keyof Cfg['resources'] & string>(
		keys: readonly RK[]
	): SystemBuilder<Cfg, Queries, Label, SysGroups, RK, Singletons, AllowedGroups, World> {
		this._setResourceKeys(keys);
		return this;
	}

	/** Updating this builder's key snapshot changes the resource view of subsequent callbacks. */
	private _setResourceKeys<RK extends keyof Cfg['resources'] & string>(
		keys: readonly RK[]
	): asserts this is SystemBuilder<Cfg, Queries, Label, SysGroups, RK, Singletons, AllowedGroups, World> {
		this._resourceKeys = [...keys];
	}

	/**
	 * Add a query definition to the system.
	 *
	 * Reads are readonly by default. Declare required writes with `mutates`.
	 * Matching entities are marked even on no-ops and exceptions.
	 */
	addQuery<
		QueryName extends string,
		const Definition extends QueryDefinition<Cfg['components']>,
	>(
		name: QueryName extends keyof Queries | keyof Singletons ? never : QueryName,
		definition: Definition & QueryAccess<Definition>
	): SystemBuilder<Cfg, Queries & Record<QueryName, Definition>, Label, SysGroups, ResourceKeys, Singletons, AllowedGroups, World> {
		// Cast is needed because TypeScript can't preserve the type information
		// when modifying an object property
		const newBuilder = this as any;
		newBuilder.queries = {
			...this.queries,
			[name]: { ...definition },
		};
		return newBuilder;
	}

	/**
	 * Add a singleton query — a named query that yields a single
	 * `FilteredEntity | undefined` instead of an array. Surfaces on the
	 * process context's `queries` object alongside regular queries.
	 *
	 * When multiple entities match, the first is returned (no error). Use
	 * the instance-level `getSingleton` / `tryGetSingleton` helpers on
	 * `ECSpresso` if you need strictness guarantees.
	 *
	 * Reads are readonly by default. Declare required writes with `mutates`.
	 * Matching entities are marked even on no-ops and exceptions.
	 */
	addSingleton<
		SingletonName extends string,
		const Definition extends QueryDefinition<Cfg['components']>,
	>(
		name: SingletonName extends keyof Queries | keyof Singletons ? never : SingletonName,
		definition: Definition & QueryAccess<Definition>
	): SystemBuilder<Cfg, Queries, Label, SysGroups, ResourceKeys, Singletons & Record<SingletonName, Definition>, AllowedGroups, World> {
		const newBuilder = this as any;
		newBuilder.singletons = {
			...this.singletons,
			[name]: { ...definition },
		};
		return newBuilder;
	}

	/**
	 * Set the system's process function that runs each update.
	 * The callback receives a single context object { queries, dt, ecs, resources? }.
	 * The context is pre-allocated per system and reused every frame.
	 * @param process Function to process entities matching the system's queries each update
	 * @returns This SystemBuilder instance for method chaining
	 */
	setProcess(
		process: SystemProcessFn<Cfg, Queries, ResourceKeys, Singletons, World>
	): this {
		this.processFunction = this._wrapWithResources(process as (ctx: unknown) => void);
		return this;
	}

	private _wrapWithResources(
		process: (ctx: unknown) => void,
	): InternalProcessFunction<Cfg, Queries, Singletons> {
		if (!this._resourceKeys?.length) {
			return process as unknown as InternalProcessFunction<Cfg, Queries, Singletons>;
		}
		const keys = this._resourceKeys;
		const resolved: Record<string, unknown> = {};
		return ((ctx) => {
			for (const key of keys) {
				resolved[key] = ctx.ecs.getResource(key);
			}
			(ctx as Record<string, unknown>)['resources'] = resolved;
			process(ctx);
		}) as InternalProcessFunction<Cfg, Queries, Singletons>;
	}

	/**
	 * Inline-query terminator: define a single query and a per-entity callback
	 * in one call. Collapses the common `addQuery` + `setProcess` + for-loop
	 * pattern into a single chain step.
	 *
	 * Only valid on a builder with no prior queries or process function —
	 * TypeScript narrows `this` to `never` otherwise, and a runtime guard
	 * throws for untyped callers. For multi-query systems use
	 * `addQuery` + `setProcess`.
	 *
	 * When `mutates` is declared, the callback may `return false` to skip the
	 * auto-mark for that specific entity. Returning `true`, `undefined`, or
	 * any other value stamps all components listed in `mutates`. A throw also
	 * publishes the current entity’s marks. Other values are readonly.
	 *
	 * @param definition Inline query definition (with / without / optional / changed / parentHas / mutates)
	 * @param process Callback invoked once per matching entity each frame
	 */
	setProcessEach<
		const Definition extends QueryDefinition<Cfg['components']>,
	>(
		this: [keyof Queries] extends [never]
			? [keyof Singletons] extends [never]
				? SystemBuilder<Cfg, Queries, Label, SysGroups, ResourceKeys, Singletons, AllowedGroups, World>
				: never
			: never,
		definition: Definition & QueryAccess<Definition>,
		process: (ctx: {
			entity: QueryResultEntity<Cfg['components'], Definition>;
			dt: number;
			ecs: World;
		} & ([ResourceKeys] extends [never]
			? {}
			: { resources: { readonly [K in ResourceKeys]: Cfg['resources'][K] } })
		) => boolean | void,
	): SystemBuilder<
		Cfg,
		Queries & Record<ProcessEachKey, Definition>,
		Label,
		SysGroups,
		ResourceKeys,
		Singletons,
		AllowedGroups,
		World
	> {
		// The conditional `this:` parameter cannot be introspected in the body — cast to access private fields.
		const self = this as unknown as {
			queries: Record<string, unknown>;
			singletons: Record<string, unknown>;
			processFunction?: unknown;
			_wrapWithResources(fn: (ctx: unknown) => void): InternalProcessFunction<Cfg, Queries, Singletons>;
		};

		if (Object.keys(self.queries).length > 0 || Object.keys(self.singletons).length > 0 || self.processFunction !== undefined) {
			throw new Error(
				'setProcessEach requires a SystemBuilder with no prior queries, singletons, or process function. ' +
				'Use addQuery + setProcess for multi-query systems.',
			);
		}

		const query: QueryDefinition<Cfg['components']> = { ...definition };
		perEntityQueries.add(query);
		self.queries[PROCESS_EACH_QUERY] = query;

		const perEntityCtx = {
			entity: undefined as unknown,
			dt: 0,
			ecs: undefined as unknown,
			resources: undefined as unknown,
		};

		const iterate = (ctx: unknown) => {
			const frameCtx = ctx as {
				queries: Record<string, ReadonlyArray<{ id: number }>>;
				dt: number;
				ecs: { entityManager: { readonly isClosed: boolean; markChangedByIdx: (id: number, idx: number) => void } };
				resources?: unknown;
			};
			const entities = frameCtx.queries[PROCESS_EACH_QUERY];
			if (!entities) return;
			// _mutatesIdx is pre-resolved at system registration in ecspresso._registerSystem.
			const idxs = query._mutatesIdx;
			perEntityCtx.dt = frameCtx.dt;
			perEntityCtx.ecs = frameCtx.ecs;
			perEntityCtx.resources = frameCtx.resources;
			const em = frameCtx.ecs.entityManager;
			for (let i = 0; i < entities.length; i++) {
				const entity = entities[i];
				if (!entity) continue;
				perEntityCtx.entity = entity;
				let skipMark = false;
				try {
					skipMark = (process as (c: unknown) => boolean | void)(perEntityCtx) === false;
				} finally {
					if (idxs && !skipMark && !em.isClosed) {
						for (let j = 0; j < idxs.length; j++) {
							const idx = idxs[j];
							if (idx !== undefined) em.markChangedByIdx(entity.id, idx);
						}
					}
				}
			}
		};

		self.processFunction = self._wrapWithResources(iterate);
		return this as unknown as SystemBuilder<
			Cfg,
			Queries & Record<ProcessEachKey, Definition>,
			Label,
			SysGroups,
			ResourceKeys,
			Singletons,
			AllowedGroups,
			World
		>;
	}

	/**
	 * Register a callback that fires once per entity the first time it appears
	 * in a query's results. Fires before process. Automatic cleanup when entity
	 * leaves the query so re-entry fires the callback again.
	 * @param queryName Name of a query previously added via addQuery
	 * @param callback Function called with the entity and ecs instance
	 * @returns This SystemBuilder instance for method chaining
	 */
	setOnEntityEnter<QN extends keyof Queries & string>(
		queryName: QN,
		callback: (ctx: {
			entity: QueryResults<Cfg['components'], Queries>[QN][number];
			ecs: World;
		}) => void,
	): this {
		this._entityEnterHandlers[queryName] = callback;
		return this;
	}

	/**
	 * Set the onDetach lifecycle hook
	 * Called when the system is removed from the ECS
	 * @param onDetach Function receiving the world and a CleanupControl when this
	 * system is detached from the ECS
	 * @returns This SystemBuilder instance for method chaining
	 */
	setOnDetach(
		onDetach: SystemDetachFn<Cfg, World>
	): this {
		this.detachFunction = onDetach;
		return this;
	}

	/**
	 * Set the onInitialize lifecycle hook.
	 *
	 * Fires exactly once per system. For systems added before `initialize()`,
	 * the hook is awaited inside `initialize()` itself. For systems added
	 * after `initialize()` has returned, the hook fires on registration (at
	 * the next `update()`'s finalize step) — async hooks run independently of
	 * the first `process` call, and world disposal waits for them to settle.
	 *
	 * @param onInitialize Function to run when this system is initialized
	 * @returns This SystemBuilder instance for method chaining
	 */
	setOnInitialize(
		onInitialize: SystemLifecycleFn<Cfg, World>
	): this {
		this.initializeFunction = onInitialize;
		return this;
	}

	/**
	 * Set event handlers for the system
	 * These handlers will be automatically subscribed when the system is attached
	 * @param handlers Object mapping event names to handler functions
	 * @returns This SystemBuilder instance for method chaining
	 */
	setEventHandlers(
		handlers: {
			[EventName in keyof Cfg['events']]?: (ctx: {
				data: Cfg['events'][EventName];
				ecs: CallbackWorld<Cfg, World>;
			}) => void;
		}
	): this {
		this.eventHandlers = handlers;
		return this;
	}
}

// Helper type definitions

// Infer the definition first so changed and mutates cannot widen membership.
type QueryAccess<D extends { with: readonly PropertyKey[] }> = {
	changed?: ReadonlyArray<NoInfer<D['with'][number]>>;
	mutates?: ReadonlyArray<NoInfer<D['with'][number]>>;
};

type QueryResults<
	ComponentTypes extends object,
	Queries extends Record<string, QueryDefinition<ComponentTypes>>,
	Singletons extends Record<string, QueryDefinition<ComponentTypes>> = {},
> = {
	readonly [Name in keyof Queries]: Name extends string ? ReadonlyArray<QueryResultEntity<ComponentTypes, Queries[Name]>> : never;
} & {
	readonly [Name in keyof Singletons]: Name extends string ? QueryResultEntity<ComponentTypes, Singletons[Name]> | undefined : never;
};

/**
 * Context object passed to system process functions.
 * Pre-allocated per system and reused every frame (zero per-frame allocation).
 * When resources are declared via withResources(), the context includes a
 * `resources` field whose values are refreshed before each process call.
 */
export type ProcessContext<
	Cfg extends WorldConfig,
	Queries extends Record<string, QueryDefinition<Cfg['components']>>,
	ResourceKeys extends keyof Cfg['resources'] = never,
	Singletons extends Record<string, QueryDefinition<Cfg['components']>> = {},
	World extends ECSpresso<Cfg> = ECSpresso<Cfg>,
> = {
	queries: QueryResults<Cfg['components'], Queries, Singletons>;
	dt: number;
	ecs: World;
} & ([ResourceKeys] extends [never]
	? {}
	: { resources: { readonly [K in ResourceKeys]: Cfg['resources'][K] } });

/**
 * Function signature for system process methods.
 * Receives a single context object with queries, dt, ecs, and optionally resources.
 */
export type SystemProcessFn<
	Cfg extends WorldConfig,
	Queries extends Record<string, QueryDefinition<Cfg['components']>>,
	ResourceKeys extends keyof Cfg['resources'] = never,
	Singletons extends Record<string, QueryDefinition<Cfg['components']>> = {},
	World extends ECSpresso<Cfg> = ECSpresso<Cfg>,
> = (ctx: ProcessContext<Cfg, Queries, ResourceKeys, Singletons, World>) => void;

/**
 * Internal process function used for storage on System objects.
 * When resources are declared, the SystemBuilder wraps the user's function
 * to resolve and cache resources on the context object.
 */
type InternalProcessFunction<
	Cfg extends WorldConfig,
	Queries extends Record<string, QueryDefinition<Cfg['components']>>,
	Singletons extends Record<string, QueryDefinition<Cfg['components']>> = {},
> = (ctx: ProcessContext<Cfg, Queries, never, Singletons>) => void;

/**
 * Type for system lifecycle functions
 * These can be asynchronous
 */
export type SystemLifecycleFn<Cfg extends WorldConfig, World extends ECSpresso<Cfg> = ECSpresso<Cfg>> = (
	ecs: World,
) => void | Promise<void>;

/**
 * Type for system detach callbacks. Cleanup may request world disposal through
 * the explicit control without waiting on its own completion barrier.
 */
export type SystemDetachFn<Cfg extends WorldConfig, World extends ECSpresso<Cfg> = ECSpresso<Cfg>> = (
	ecs: World,
	cleanup: CleanupControl,
) => void | Promise<void>;
