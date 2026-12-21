import { assertSystemGroup, type SystemGroupRef } from './system-group-ref';
import { beginFrame, frameCounts, recordSystem, type DiagnosticsFrame, type FrameWork } from './frame-diagnostics';
import EntityManager from "./entity-manager";
import EventBus from "./event-bus";
import ResourceManager, { type ResourceFactoryWithDeps, type ResourceDirectValue } from "./resource-manager";
import AssetManager from "./asset-manager";
import ScreenManager from "./screen-manager";
import ReactiveQueryManager, { type ReactiveQueryDefinition } from "./reactive-query-manager";
import { assertReactiveQueryRef, type ReactiveQueryRef } from './reactive-query-ref';
import CommandBuffer from "./command-buffer";
import type { System, SystemPhase, FilteredEntity, Entity, QueryDefinition, RemoveEntityOptions, HierarchyEntry, HierarchyIteratorOptions } from "./types";
import type { Plugin } from "./plugin";
import { type Installation, PluginInstallationError, registrationView, removalOrder } from './plugin-lifetime';
import {
	type SystemDefaults,
	type SystemRegistrar,
} from "./system-registrar";
import { SystemBuilder, isProcessEachQuery, type NewSystemBuilder } from "./system-builder";
import { assertSystemRef, type SystemRef } from './system-ref';
import { buildSystemSchedule } from './system-schedule';
import { checkRequiredCycle } from "./utils/check-required-cycle";
import { version } from "../package.json";
import type { AssetDefinition, AssetHandle, AssetEvents } from "./asset-types";
import type { ScreenDefinition, ScreenEvents } from "./screen-types";
import { ECSpressoBuilder } from "./ecspresso-builder";
import type { WorldConfig, EmptyConfig, ConflictingSlot, MissingRequirementSlot } from "./type-utils";
import { createCleanupControl, createDeferred, type CleanupControl } from "./cleanup-control";

/**
	* Interface declaration for ECSpresso constructor to ensure type augmentation works properly.
	* This merges with the class declaration below.
*/
export default interface ECSpresso<
	Cfg extends WorldConfig = EmptyConfig,
	Labels extends string = string,
	Groups extends string = string,
	AssetGroupNames extends string = string,
	ReactiveQueryNames extends string = string,
> {
	/**
		* Default constructor
	*/
	new(): ECSpresso<Cfg, Labels, Groups, AssetGroupNames, ReactiveQueryNames>;
}

const PHASE_ORDER: readonly SystemPhase[] = [
	'preUpdate', 'fixedUpdate', 'update', 'postUpdate', 'render',
];

type WorldLifecycleState = 'active' | 'disposing' | 'disposed';

interface SystemDetachOperation {
	readonly promise: Promise<void>;
	trackedByDisposal: boolean;
}

function asError(value: unknown): Error {
	return value instanceof Error ? value : new Error(String(value));
}

function aggregateErrors(errors: readonly unknown[], message: string): Error {
	if (errors.length === 1) {
		return asError(errors[0]);
	}
	return new AggregateError(errors, message);
}

function copySystemDefaults<Cfg extends WorldConfig>(
	defaults: SystemDefaults<Cfg>,
): SystemDefaults<Cfg> {
	return {
		...defaults,
		inScreens: defaults.inScreens === undefined
			? undefined
			: [...defaults.inScreens],
		excludeScreens: defaults.excludeScreens === undefined
			? undefined
			: [...defaults.excludeScreens],
	};
}

/**
 * Branded sentinel used as the expected-parameter type when `installPlugin`
 * detects an incompatible or unsatisfied plugin. The template-literal message
 * surfaces in the TypeScript error, pointing at the failing WorldConfig slot.
 * Uninhabitable at the value level (the symbol key is unreachable), so the
 * argument is still rejected.
 */
declare const __pluginError: unique symbol;
export type PluginError<M extends string> = { readonly [__pluginError]: M };

/**
 * Resolves to the expected parameter type for `installPlugin` given a world
 * config and a plugin's generic parameters:
 * - `Plugin<PCfg, PReq, ...>` when compatible and all requirements are met.
 * - `PluginError<"Plugin's X conflict with this world...">` when any slot conflicts.
 * - `PluginError<"Plugin requires X not provided by this world">` when a requirement is missing.
 *
 * Exported so tests can assert the exact parameter type `installPlugin`
 * produces without duplicating the conditional logic.
 */
export type InstallPluginParam<
	Cfg extends WorldConfig,
	PCfg extends WorldConfig,
	PReq extends WorldConfig,
	BL extends string,
	BG extends string,
	BAG extends string,
	BRQ extends string,
> =
	[ConflictingSlot<Cfg, PCfg>] extends [never]
		? [MissingRequirementSlot<Cfg, PReq>] extends [never]
			? Plugin<PCfg, PReq, BL, BG, BAG, BRQ>
			: PluginError<`Plugin requires ${MissingRequirementSlot<Cfg, PReq>} not provided by this world`>
		: PluginError<`Plugin's ${ConflictingSlot<Cfg, PCfg>} conflict with this world (same key, different type)`>;


/**
	* ECSpresso is the central ECS framework class that connects all features.
	* It handles creation and management of entities, components, and systems, and provides lifecycle hooks.
*/
export default class ECSpresso<
	Cfg extends WorldConfig = EmptyConfig,
	Labels extends string = string,
	Groups extends string = string,
	AssetGroupNames extends string = string,
	ReactiveQueryNames extends string = string,
> {
	// Phantom type property for structural type extraction (no runtime cost).
	declare readonly _cfg: Cfg;

	/** Library version*/
	public static readonly VERSION = version;

	/** Access/modify stored components and entities*/
	private _entityManager: EntityManager<Cfg['components']>;
	/** Publish/subscribe to events*/
	private _eventBus: EventBus<Cfg['events']>;
	/** Access/modify registered resources*/
	private _resourceManager: ResourceManager<Cfg['resources'], ECSpresso<Cfg>>;
	/** Command buffer for deferred structural changes */
	private _commandBuffer: CommandBuffer<Cfg>;

	/** Registered systems that will be updated in order*/
	private _systems: Array<System<Cfg, any, any>> = [];
	/** Systems grouped by execution phase, each sorted by priority */
	private _phaseSystems: Record<SystemPhase, Array<System<Cfg, any, any>>> = {
		preUpdate: [], fixedUpdate: [], update: [], postUpdate: [], render: [],
	};
	private readonly _plugins = new Map<string, Installation<Cfg>>();
	private readonly _removingPlugins = new Map<string, { owner: Installation<Cfg>; completion: Promise<void> }>();
	private readonly _owners = new WeakMap<object, Installation<Cfg>>();
	private readonly _resourceOwners = new Map<keyof Cfg['resources'], Installation<Cfg>>();
	private readonly _queryOwners = new Map<string | ReactiveQueryRef, Installation<Cfg>>();
	/** Set for one synchronous registration call, never across an await. */
	private _registering?: Installation<Cfg>;
	/** Entity IDs scoped to a specific screen — removed on that screen's exit */
	private _screenScopedEntities: Map<string, Set<number>> = new Map();
	/** Reverse index: entity ID -> scope screen name, for O(1) cleanup on remove */
	private _entityScreenScope: Map<number, string> = new Map();
	/**
	 * Active screen scope hint set during a screen-gated system's process tick.
	 * spawn / spawnChild / commands.spawn fall back to this when the caller did
	 * not pass an explicit `scope`. `null` means no hint (not in a gated tick,
	 * or system has no `inScreens` matching the current screen).
	 */
	private _activeScopeHint: (keyof Cfg['screens'] & string) | null = null;
	/** Disabled system groups */
	private _disabledGroups = new Set<string | SystemGroupRef>();
	/** Asset manager for loading and accessing assets */
	private _assetManager: AssetManager<Cfg['assets']> | null = null;
	/** Screen manager for state/screen transitions */
	private _screenManager: ScreenManager<Cfg['screens']> | null = null;
	/** Reactive query manager for enter/exit callbacks */
	private _reactiveQueryManager: ReactiveQueryManager<Cfg, ReactiveQueryNames>;
	/** Post-update hooks to be called after all systems in update() */
	private _postUpdateHooks: Array<(ctx: { ecs: ECSpresso<Cfg>; dt: number }) => void> = [];
	/** Global tick counter, incremented at the end of each update() */
	private _currentTick: number = 0;
	private _completedFixedSteps = 0;
	/** Per-system last-seen change sequence for change detection */
	private _systemLastSeqs: Map<object, number> = new Map();
	/** Change threshold used for public getEntitiesWithQuery and between-system resolution */
	private _changeThreshold: number = 0;
	/** Fixed timestep interval in seconds (default: 1/60) */
	private _fixedDt: number = 1 / 60;
	/** Accumulated time for fixed update steps */
	private _fixedAccumulator: number = 0;
	/** Interpolation alpha between fixed steps (accumulator / fixedDt) */
	private _interpolationAlpha: number = 0;
	/** Maximum fixed update steps per frame (spiral-of-death protection) */
	private _maxFixedSteps: number = 8;
	/** Registry of required component relationships: trigger -> [{component, factory}] */
	private _requiredComponents: Map<keyof Cfg['components'], Array<{ component: keyof Cfg['components']; factory: (triggerValue: unknown) => unknown }>> = new Map();
	/** Pending plugin assets awaiting manager creation at build time */
	private _pendingPluginAssets: Array<[string, AssetDefinition<unknown>]> = [];
	/** Pending plugin screens awaiting manager creation at build time */
	private _pendingPluginScreens: Array<[string, ScreenDefinition<any, any>]> = [];
	/** Whether diagnostics timing collection is enabled */
	private _diagnosticsEnabled: boolean = false;
	private _diagnosticsFrame: DiagnosticsFrame | null = null;
	private _frameWork?: FrameWork;
	/** Per-system timing in ms, populated when diagnostics enabled */
	private _systemTimings: Map<string, number> = new Map();
	/** Per-phase timing in ms, populated when diagnostics enabled */
	private _phaseTimings: Record<SystemPhase, number> = {
		preUpdate: 0, fixedUpdate: 0, update: 0, postUpdate: 0, render: 0,
	};
	/** Per-system per-query seen entity IDs for onEntityEnter tracking */
	private _entityEnterTracking: Map<object, Map<string, Set<number>>> = new Map();
	/** Event subscription disposers registered for each system */
	private _systemEventUnsubscribers: Map<object, Array<() => void>> = new Map();
	/** Shared reusable set for per-tick entity enter comparison (avoids allocation) */
	private _entityEnterFrameSet: Set<number> = new Set();
	/** Pre-allocated process context per system (avoids per-frame allocation) */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cascades from System<Cfg, any, any>; can't remove without existential types
	private _systemContexts: WeakMap<object, { queries: Record<string, any>; dt: number; ecs: ECSpresso<Cfg> }> = new WeakMap();
	/** Shared scratch array for singleton query resolution (cleared and reused each resolution) */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches EntityManager output-array shape
	private _singletonScratch: any[] = [];
	/** Pending system builders retained until finalization or teardown. */
	private _pendingFinalizers: Array<() => System<Cfg, any, any>> = [];
	private _batchingRegistrations = false;
	/** A failed assembly must never fall back to a previously valid schedule. */
	private _scheduleDirty = false;
	/** Whether `initialize()` has completed — flips the onInitialize firing path for late-added systems */
	private _initializeFired = false;
	private _systemsInitialized: WeakSet<object> = new WeakSet();
	/** World lifecycle state. Disposal becomes visible before asynchronous cleanup starts. */
	private _lifecycleState: WorldLifecycleState = 'active';
	/** Shared completion promise for concurrent world disposal calls */
	private _disposePromise: Promise<void> | undefined;
	/** In-flight initialization, if initialize() is currently running */
	private _initializePromise: Promise<void> | undefined;
	/** Late system initialization promises that must settle before teardown completes */
	private _pendingSystemInitializations: Set<Promise<void>> = new Set();
	/** Detach operations started by removeSystem that teardown must observe. */
	private _pendingSystemDetaches: Set<SystemDetachOperation> = new Set();
	/** Failed detaches that settled before world teardown reached its barrier. */
	private _completedSystemDetachErrors: unknown[] = [];
	/** Cleanup already started by standalone plugin uninstall. */
	private _pendingPluginCleanups = new Set<Promise<void>>();
	private _completedPluginCleanupErrors: unknown[] = [];
	/** Unsubscribers for lifecycle hooks installed on the entity manager */
	private _lifecycleUnsubscribers: Array<() => void> = [];
	/** Unsubscriber for the world-owned screen-exit cleanup handler */
	private _screenExitUnsubscribe: (() => void) | undefined;
	/** Portable non-blocking disposal capability supplied only to cleanup hooks. */
	private readonly _cleanupControl: CleanupControl;

	/**
		* Creates a new ECSpresso instance.
	*/
	constructor() {
		this._entityManager = new EntityManager<Cfg['components']>();
		this._eventBus = new EventBus<Cfg['events']>();
		this._cleanupControl = createCleanupControl(() => this.dispose());
		this._resourceManager = new ResourceManager<Cfg['resources'], ECSpresso<Cfg>>(
			() => this.dispose(),
			(key, error) => {
				const owner = this._resourceOwners.get(key);
				if (owner) return this._failedInitialization(owner, error);
				throw error;
			},
			key => this._resourceOwners.get(key)?.view,
			(key, error) => {
				const owner = this._resourceOwners.get(key);
				if (!owner || owner.closing) return error;
				return new PluginInstallationError(error, this._removeInstallation(owner, true));
			},
		);
		this._reactiveQueryManager = new ReactiveQueryManager<Cfg, ReactiveQueryNames>(this._entityManager, this);
		this._commandBuffer = new CommandBuffer<Cfg>(this);

		// Wire up lifecycle hooks for change detection, required components, and reactive queries
		this._subscribeLifecycleHooks();
	}

	private _assertActive(operation: string): void {
		if (this._lifecycleState === 'active') return;
		throw new Error(`Cannot ${operation}: world is ${this._lifecycleState}`);
	}

	private _getCurrentScreen(): (keyof Cfg['screens'] & string) | null {
		return (this._screenManager?.getCurrentScreen() ?? null) as (keyof Cfg['screens'] & string) | null;
	}

	private _isSystemActive(
		system: System<Cfg, any, any>,
		currentScreen: (keyof Cfg['screens'] & string) | null = this._getCurrentScreen(),
	): boolean {
		if (system.groups?.some(group => this._disabledGroups.has(group))) return false;
		if (system.groupRefs?.some(ref => this._disabledGroups.has(ref))) return false;
		if (system.inScreens?.length && (currentScreen === null || !system.inScreens.includes(currentScreen))) return false;
		if (system.excludeScreens?.length && currentScreen !== null && system.excludeScreens.includes(currentScreen)) return false;
		if (!system.requiredAssets?.length || !this._assetManager) return true;
		return system.requiredAssets.every(assetKey => this._assetManager?.isLoaded(assetKey) ?? false);
	}

	/**
	 * Subscribes to EntityManager lifecycle hooks for change detection,
	 * required component auto-addition, and reactive query tracking.
	 * @private
	 */
	private _subscribeLifecycleHooks(): void {
		// afterComponentAdded → mark changed + auto-add required components
		this._lifecycleUnsubscribers.push(this._entityManager.onAfterComponentAdded((entityId, componentName) => {
			this._entityManager.markChanged(entityId, componentName);

			// Auto-add required components (recursive via addComponent → this hook)
			const reqs = this._requiredComponents.get(componentName);
			if (reqs) {
				const entity = this._entityManager.getEntity(entityId);
				if (entity) {
					const triggerValue = entity.components[componentName];
					for (const { component, factory } of reqs) {
						if (this._entityManager._pendingBatchKeys?.has(component)) continue;
						if (!(component in entity.components)) {
							this._entityManager.addComponent(entityId, component, factory(triggerValue) as Cfg['components'][keyof Cfg['components']]);
						}
					}
				}
			}
		}));

		// afterEntityMutated → recheck reactive queries (entity itself + children for parentHas)
		this._lifecycleUnsubscribers.push(this._entityManager.onAfterEntityMutated((entityId) => {
			const entity = this._entityManager.getEntity(entityId);
			if (entity) {
				this._reactiveQueryManager.recheckEntityAndChildren(entity);
			}
		}));

		// afterComponentRemoved → notify reactive query manager
		this._lifecycleUnsubscribers.push(this._entityManager.onAfterComponentRemoved((entityId, componentName) => {
			const entity = this._entityManager.getEntity(entityId);
			if (entity) {
				this._reactiveQueryManager.onComponentRemoved(entity, componentName);
			}
		}));

		// beforeEntityRemoved → notify reactive query manager + drain screen-scope tracking
		this._lifecycleUnsubscribers.push(this._entityManager.onBeforeEntityRemoved((entityId) => {
			this._reactiveQueryManager.onEntityRemoved(entityId);
			const scope = this._entityScreenScope.get(entityId);
			if (scope !== undefined) {
				this._entityScreenScope.delete(entityId);
				this._screenScopedEntities.get(scope)?.delete(entityId);
			}
		}));

		// afterParentChanged → recheck child entity for parentHas queries
		this._lifecycleUnsubscribers.push(this._entityManager.onAfterParentChanged((childId) => {
			if (this._reactiveQueryManager.hasParentHasQueries) {
				const childEntity = this._entityManager.getEntity(childId);
				if (childEntity) {
					this._reactiveQueryManager.recheckEntity(childEntity);
				}
			}
		}));
	}

	/**
		* Creates a new ECSpresso builder for type-safe plugin installation.
		* Types are inferred from the builder chain — use `.withPlugin()`,
		* `.withComponentTypes<T>()`, `.withEventTypes<T>()`, and `.withResource()`
		* to accumulate types without manual aggregate interfaces.
	 *
		* @returns A builder instance for fluent method chaining
	 *
		* @example
		* ```typescript
		* const ecs = ECSpresso.create()
	 *	 .withPlugin(createRenderer2DPlugin({ ... }))
	 *	 .withPlugin(createPhysics2DPlugin())
	 *	 .withComponentTypes<{ player: true; enemy: { type: string } }>()
	 *	 .withEventTypes<{ gameStart: true }>()
	 *	 .withResource('score', { value: 0 })
	 *	 .build();
	 *
	 * type ECS = typeof ecs;
		* ```
	*/
	static create<Cfg2 extends WorldConfig = EmptyConfig>(): ECSpressoBuilder<Cfg2, never, never, never, never> {
		return new ECSpressoBuilder<Cfg2, never, never, never, never>();
	}

	/**
		* Adds a system directly to this ECSpresso instance.
		* The system is registered when initialize() or update() is next called.
		* @param label A system label or a reference to bind using its name as the label.
		* @returns A SystemBuilder instance for method chaining
	*/
	addSystem(label: string | SystemRef): NewSystemBuilder<Cfg, this> {
		return this._createSystemBuilder(label, this._registering?.defaults);
	}

	/**
	 * Create a narrow capability for registering systems with snapshotted
	 * shared defaults.
	 */
	systemScope(defaults: SystemDefaults<Cfg>): SystemRegistrar<Cfg, string, string, this> {
		this._assertActive('create a system scope');
		const capturedDefaults = copySystemDefaults(defaults);
		const owner = this._registering;
		return {
			addSystem: (label) =>
				this._createSystemBuilder(label, capturedDefaults, owner),
		};
	}

	private _createSystemBuilder(
		label: string | SystemRef,
		defaults?: SystemDefaults<Cfg>,
		owner = this._registering,
	): NewSystemBuilder<Cfg, this> {
		this._assertActive('register a system');
		if (owner?.closing) throw new Error(`Plugin '${owner.id}' is closing`);
		if (typeof label !== 'string') assertSystemRef(label);
		const builder = new SystemBuilder<Cfg, {}, string, never, never, {}, string, this>(typeof label === 'string' ? label : label.name, defaults);
		if (typeof label !== 'string') builder.withRef(label);
		const finalize = () => {
			const system = builder._createSystemObject();
			if (owner) this._owners.set(system, owner);
			return system;
		};
		if (owner) this._owners.set(finalize, owner);
		this._pendingFinalizers.push(finalize);
		return builder;
	}

	/**
	 * Finalize and register all pending system builders.
	 * @private
	 */
	private _finalizePendingBuilders(validate = true): void {
		if (this._lifecycleState !== 'active') return;
		try {
			this._batchingRegistrations = true;
			while (this._pendingFinalizers.length > 0) {
				const finalize = this._pendingFinalizers.shift();
				if (finalize) this._registerSystem(finalize());
			}
		} finally {
			this._batchingRegistrations = false;
		}
		if (validate && this._scheduleDirty) this._rebuildPhaseSystems();
	}

	/**
	 * Update all systems across execution phases.
	 * Phases run in order: preUpdate -> fixedUpdate -> update -> postUpdate -> render.
	 * The fixedUpdate phase uses a time accumulator for deterministic fixed-timestep simulation.
	 * @param deltaTime Time elapsed since the last update (in seconds)
	 */
	update(deltaTime: number) {
		if (this._lifecycleState !== 'active') return;
		this._finalizePendingBuilders();
		if (this._lifecycleState !== 'active') return;
		if (!this._diagnosticsEnabled) return this._update(deltaTime, false);

		const frame = beginFrame(this._completedFixedSteps, this._entityManager.changeSeq, this._disabledGroups);
		this._frameWork = frame;
		this._entityManager[frameCounts] = frame.counts;
		this._eventBus[frameCounts] = frame.counts;
		try {
			this._update(deltaTime, true);
		} finally {
			this._frameWork = undefined;
			this._entityManager[frameCounts] = undefined;
			this._eventBus[frameCounts] = undefined;
		}
	}

	private _update(deltaTime: number, timing: boolean): void {
		const currentScreen = this._getCurrentScreen();
		// Pin processing order for this entire update, including repeated fixed steps.
		// Runtime edits assemble the next schedule; removals are skipped immediately.
		const phaseSystems = this._phaseSystems;

		// 1. preUpdate phase
		this._runPhase('preUpdate', deltaTime, currentScreen, timing, phaseSystems.preUpdate);
		if (this._lifecycleState !== 'active') return;

		// 2. fixedUpdate phase — accumulate time and step N times
		const fixedT0 = timing ? performance.now() : 0;
		this._fixedAccumulator += deltaTime;
		let steps = 0;
		while (this._lifecycleState === 'active' && this._fixedAccumulator >= this._fixedDt && steps < this._maxFixedSteps) {
			this._executePhase('fixedUpdate', phaseSystems.fixedUpdate, this._fixedDt, currentScreen);
			this._commandBuffer.playback(this);
			this._fixedAccumulator -= this._fixedDt;
			steps++;
			if (this._lifecycleState === 'active') this._completedFixedSteps++;
		}
		if (this._lifecycleState !== 'active') return;
		// Clamp accumulator if we hit the spiral-of-death cap
		if (this._fixedAccumulator >= this._fixedDt) {
			if (this._frameWork) this._frameWork.discardedTime = this._fixedAccumulator;
			this._fixedAccumulator = 0;
		}
		if (this._frameWork) {
			this._phaseTimings.fixedUpdate = performance.now() - fixedT0;
		}
		// Compute interpolation alpha for render-phase smoothing
		this._interpolationAlpha = this._fixedAccumulator / this._fixedDt;

		// 3. update phase
		this._runPhase('update', deltaTime, currentScreen, timing, phaseSystems.update);
		if (this._lifecycleState !== 'active') return;

		// 4. postUpdate phase
		this._runPhase('postUpdate', deltaTime, currentScreen, timing, phaseSystems.postUpdate);
		if (this._lifecycleState !== 'active') return;

		// 5. Post-update hooks (between postUpdate and render, preserving existing behavior)
		for (const hook of this._postUpdateHooks) {
			if (this._lifecycleState !== 'active') return;
			if (this._scheduleDirty) this._rebuildPhaseSystems();
			hook({ ecs: this, dt: deltaTime });
		}
		if (this._lifecycleState !== 'active') return;
		if (this._scheduleDirty) this._rebuildPhaseSystems();

		// 6. render phase
		this._runPhase('render', deltaTime, currentScreen, timing, phaseSystems.render);

		// 7. Flush observed resources — shallow-diff any resource with active
		// subscribers and fire callbacks for in-place mutations.
		this._resourceManager.flushObserved();

		// Set change threshold to current sequence so that public
		// getEntitiesWithQuery (called between updates) sees command
		// buffer marks but not stale ones.
		this._changeThreshold = this._entityManager.changeSeq;

		// Increment tick counter (frame counter only)
		this._currentTick++;
		const frame = this._frameWork;
		if (frame) {
			this._diagnosticsFrame = {
				tick: this._currentTick,
				screen: currentScreen,
				disabledGroups: frame.disabledGroups,
				fixedSteps: this._completedFixedSteps - frame.steps,
				remainingTime: this._fixedAccumulator,
				discardedTime: frame.discardedTime,
				entityCount: this.entityCount,
				...frame.counts,
				changeMarks: this._entityManager.changeSeq - frame.sequence,
				phaseTimings: { ...this._phaseTimings },
				systems: [...frame.systems.values()],
			};
		}
	}

	/**
	 * Execute all systems in a single phase.
	 * @private
	 */
	private _executePhase(
		phase: SystemPhase,
		systems: ReadonlyArray<System<Cfg, any, any>>,
		deltaTime: number,
		currentScreen: (keyof Cfg['screens'] & string) | null
	): void {
		for (const system of systems) {
			if (this._lifecycleState !== 'active') return;
			if (!this._canProcessSystem(system)) continue;
			if (!system.process && !system.onEntityEnter) continue;
			if (!this._isSystemActive(system, currentScreen)) continue;

			// Set per-system change threshold from its last-seen sequence
			const systemThreshold = this._systemLastSeqs.get(system) ?? 0;
			this._changeThreshold = systemThreshold;

			// Get or create pre-allocated context for this system
			let ctx = this._systemContexts.get(system);
			if (!ctx) {
				ctx = { queries: {}, dt: 0, ecs: this };
				this._systemContexts.set(system, ctx);
			}
			ctx.dt = deltaTime;

			// Prepare query results for each defined query in the system
			const queryResults = ctx.queries;
			let hasResults = false;
			let hasQueries = false;

			if (system.entityQueries) {
				for (const queryName in system.entityQueries) {
					hasQueries = true;

					const query = system.entityQueries[queryName];

					if (query) {
						const existing = queryResults[queryName];
						const output = existing ?? (queryResults[queryName] = []);

						this._entityManager.getEntitiesWithQueryInto(
							output,
							query.with,
							query.without || [],
							query.changed,
							query.changed ? this._changeThreshold : undefined,
							query.parentHas,
							query._changedIdx,
						);

						if (output.length) {
							hasResults = true;
						}
					}
				}
			}

			if (system.entitySingletons) {
				const scratch = this._singletonScratch;
				for (const singletonName in system.entitySingletons) {
					hasQueries = true;

					const query = system.entitySingletons[singletonName];

					if (query) {
						this._entityManager.getEntitiesWithQueryInto(
							scratch,
							query.with,
							query.without || [],
							query.changed,
							query.changed ? this._changeThreshold : undefined,
							query.parentHas,
							query._changedIdx,
						);

						queryResults[singletonName] = scratch[0];

						if (scratch.length) {
							hasResults = true;
						}
					}
				}
			}

			// A callback may throw after a partial write. Always publish declared
			// writes before advancing the system's own observation threshold.
			try {
				// Fire onEntityEnter callbacks before process
				const enterTracking = this._entityEnterTracking.get(system);
				if (enterTracking && system.onEntityEnter) {
					for (const queryName in system.onEntityEnter) {
						if (!this._canProcessSystem(system)) break;
						const results = queryResults[queryName];
						const seenEntities = enterTracking.get(queryName);
						if (!results || !seenEntities) continue;

						const callback = system.onEntityEnter[queryName];
						if (!callback) continue;

						// Build set of current entity IDs for pruning
						const frameSet = this._entityEnterFrameSet;
						frameSet.clear();

						for (const entity of results) {
							if (!this._canProcessSystem(system)) break;
							frameSet.add(entity.id);
							if (!seenEntities.has(entity.id)) {
								seenEntities.add(entity.id);
								callback({ entity, ecs: this });
							}
						}

						// Prune stale entries (entities no longer in query results)
						for (const id of seenEntities) {
							if (!frameSet.has(id)) {
								seenEntities.delete(id);
							}
						}
					}
				}
				if (this._lifecycleState !== 'active') return;
				const canProcess = this._canProcessSystem(system);

				if (system.process && canProcess) {
					const shouldRun = hasResults || system.runWhenEmpty || !hasQueries;
					if (shouldRun) {
						const previousHint = this._activeScopeHint;
						this._activeScopeHint = system.inScreens?.length && currentScreen !== null ? currentScreen : null;
						const t0 = this._frameWork ? performance.now() : 0;
						try {
							system.process(ctx);
						} finally {
							this._activeScopeHint = previousHint;
							const work = this._frameWork;
							if (work) {
								const elapsed = performance.now() - t0;
								this._systemTimings.set(system.label, elapsed);
								recordSystem(work, phase, system, elapsed);
							}
						}
					}
				}
				if (this._lifecycleState !== 'active') return;
			} finally {
				if (system._autoMarkPairs && this._lifecycleState === 'active') {
					this._publishQueryWrites(system._autoMarkPairs, queryResults);
				}
			}
			if (this._scheduleDirty) this._rebuildPhaseSystems();

			// Record this system's last-seen sequence so it won't re-process these marks
			if (this._systemLastSeqs.has(system)) this._systemLastSeqs.set(system, this._entityManager.changeSeq);
		}
		if (this._lifecycleState === 'active' && this._scheduleDirty) this._rebuildPhaseSystems();
	}

	private _publishQueryWrites(
		autoMarkPairs: NonNullable<System<Cfg>['_autoMarkPairs']>,
		queryResults: Record<string, { id: number } | { id: number }[] | undefined>,
	): void {
		const em = this._entityManager;
		for (let p = 0; p < autoMarkPairs.length; p++) {
			const pair = autoMarkPairs[p];
			if (!pair) continue;
			const mutatesIdx = pair.mutatesIdx;
			const mutatesLen = mutatesIdx.length;
			// Skip the entity walk entirely if none of the mutated components
			// is subscribed — every markChangedByIdx call would no-op anyway.
			if (!em.hasAnySubscribed(mutatesIdx)) continue;
			if (pair.kind === 'list') {
				const results = queryResults[pair.queryName];
				if (!Array.isArray(results)) continue;
				for (let i = 0; i < results.length; i++) {
					const entity = results[i];
					if (!entity) continue;
					for (let j = 0; j < mutatesLen; j++) {
						const idx = mutatesIdx[j];
						if (idx !== undefined) em.markChangedByIdx(entity.id, idx);
					}
				}
			} else {
				const entity = queryResults[pair.queryName];
				if (!entity || Array.isArray(entity)) continue;
				for (let j = 0; j < mutatesLen; j++) {
					const idx = mutatesIdx[j];
					if (idx !== undefined) em.markChangedByIdx(entity.id, idx);
				}
			}
		}
	}

	/** Validate between framework callbacks without allocating on unchanged updates. */
	private _canProcessSystem(system: (typeof this._systems)[number]): boolean {
		if (this._lifecycleState !== 'active') return false;
		if (this._scheduleDirty) this._rebuildPhaseSystems();
		return this._systemLastSeqs.has(system);
	}

	/**
	 * Execute a non-fixed phase with optional timing, then play back the command buffer.
	 * @private
	 */
	private _runPhase(
		phase: SystemPhase,
		deltaTime: number,
		currentScreen: (keyof Cfg['screens'] & string) | null,
		timing: boolean,
		systems: Readonly<typeof this._systems>,
	): void {
		if (timing) {
			const t0 = performance.now();
			this._executePhase(phase, systems, deltaTime, currentScreen);
			if (this._frameWork) this._phaseTimings[phase] = performance.now() - t0;
		} else {
			this._executePhase(phase, systems, deltaTime, currentScreen);
		}
		this._commandBuffer.playback(this);
	}

	/**
	 * Initialize all resources and systems
	 * This method:
	 * 1. Initializes all resources that were added as factory functions
	 * 2. Sets up asset manager and loads eager assets
	 * 3. Sets up screen manager
	 * 4. Calls the onInitialize lifecycle hook on all systems
	 *
	 * This is useful for game startup to ensure all resources are ready
	 * and systems are properly initialized before the game loop begins.
	 *
	 * @returns Promise that resolves when everything is initialized
	 */
	initialize(): Promise<void> {
		this._assertActive('initialize the world');
		if (this._initializeFired) return Promise.resolve();
		if (this._initializePromise) return this._initializePromise;

		const deferred = createDeferred<void>();
		this._initializePromise = deferred.promise;
		void this._initializeInternal().then(
			() => {
				if (this._initializePromise === deferred.promise) this._initializePromise = undefined;
				deferred.resolve();
			},
			(error: unknown) => {
				if (this._initializePromise === deferred.promise) this._initializePromise = undefined;
				deferred.reject(error);
			},
		);
		return deferred.promise;
	}

	private async _initializeInternal(): Promise<void> {
		this._finalizePendingBuilders();
		await this.initializeResources();
		if (this._lifecycleState !== 'active') return;

		// Set up asset manager if present
		// Key/value casts are needed because the class generic doesn't constrain ResourceTypes
		// to contain $assets/$screen — the builder merges them into R at the type level.
		if (this._assetManager) {
			this._assetManager.setEventBus(this._eventBus as unknown as EventBus<AssetEvents<keyof Cfg['assets'] & string>>);
			await this._assetManager.loadEagerAssets();
			if (this._lifecycleState !== 'active') return;
			this._resourceManager.add('$assets' as keyof Cfg['resources'], this._assetManager.createResource() as unknown as Cfg['resources'][keyof Cfg['resources']]);
		}

		// Set up screen manager if present
		if (this._screenManager) {
			if (this._lifecycleState !== 'active') return;
			const screenBus = this._eventBus as unknown as EventBus<ScreenEvents<keyof Cfg['screens'] & string>>;
			this._screenManager.setDependencies(
				screenBus,
				this._assetManager,
				this
			);
			this._resourceManager.add('$screen' as keyof Cfg['resources'], this._screenManager.createResource() as unknown as Cfg['resources'][keyof Cfg['resources']]);
			// Drain screen-scoped entities on screen exit. Copy the set first
			// because `removeEntity` fires `beforeEntityRemoved` → mutates the set.
			this._screenExitUnsubscribe = screenBus.subscribe('screenExit', ({ screen }) => {
				const set = this._screenScopedEntities.get(screen);
				if (!set || set.size === 0) return;
				this._screenScopedEntities.delete(screen);
				for (const id of Array.from(set)) {
					this._entityScreenScope.delete(id);
					this.removeEntity(id);
				}
			});
		}

		for (const system of this._systems) {
			if (this._lifecycleState !== 'active') return;
			if (this._systemsInitialized.has(system) || !this._systemLastSeqs.has(system)) continue;
			this._systemsInitialized.add(system);
			await this._initializeSystem(system);
		}
		if (this._lifecycleState !== 'active') return;
		this._initializeFired = true;
	}

	/**
	 * Initialize specific resources or all resources that were added as factory functions but haven't been initialized yet.
	 * This is useful when you need to ensure resources are ready before proceeding.
	 * @param keys Optional array of resource keys to initialize. If not provided, all pending resources will be initialized.
	 * @returns Promise that resolves when the specified resources are initialized
	 */
	async initializeResources<K extends keyof Cfg['resources']>(...keys: K[]): Promise<void> {
		this._assertActive('initialize resources');
		await this._resourceManager.initializeResources(this, ...keys);
	}

	/**
	 * Rebuild per-phase system arrays from the flat _systems list.
	 * Explicit edges precede priority; eligible systems retain descending
	 * priority and registration ties. Replace the live cache only after validation.
	 * @private
	 */
	private _rebuildPhaseSystems(): void {
		this._phaseSystems = buildSystemSchedule(this._systems);
		this._scheduleDirty = false;
	}

	/** Phase changes and removal may repair an invalid schedule. In that case
	 * validate the proposed schedule, but never guess between duplicate bindings. */
	private _findSystem(target: Labels | SystemRef, validateSchedule: boolean) {
		if (typeof target !== 'string') assertSystemRef(target);
		this._finalizePendingBuilders(validateSchedule);
		if (typeof target === 'string') return this._systems.find(system => system.label === target);

		let match: (typeof this._systems)[number] | undefined;
		for (const system of this._systems) {
			if (system.ref !== target) continue;
			if (match) throw new Error(`System reference "${target.name}" is bound to both "${match.label}" and "${system.label}".`);
			match = system;
		}
		return match;
	}

	/**
		* Update the priority of a system
		* @param target A system label or the bound reference
		* @param priority The new priority among eligible systems (higher first)
		* @returns true if the system was found and updated, false otherwise
	*/
	updateSystemPriority(target: Labels | SystemRef, priority: number): boolean {
		const system = this._findSystem(target, true);
		if (!system) return false;

		// Set the new priority
		system.priority = priority;

		// Re-sort the systems array
		this._rebuildPhaseSystems();

		return true;
	}

	/**
	 * Move a system to a different execution phase at runtime.
	 * @param target A system label or the bound reference
	 * @param phase The target phase
	 * @returns true if the system was found and updated, false otherwise
	 */
	updateSystemPhase(target: Labels | SystemRef, phase: SystemPhase): boolean {
		const system = this._findSystem(target, false);
		if (!system) return false;

		buildSystemSchedule(this._systems.map(current => current === system ? { ...current, phase } : current));
		system.phase = phase;
		this._rebuildPhaseSystems();

		return true;
	}

	/**
	 * The interpolation alpha between fixed update steps.
	 * Ranges from 0 to <1, representing how far into the next
	 * fixed step the current frame is. Use in the render phase
	 * for smooth visual interpolation.
	 */
	get interpolationAlpha(): number {
		return this._interpolationAlpha;
	}

	/**
	 * The configured fixed timestep interval in seconds.
	 */
	get fixedDt(): number {
		return this._fixedDt;
	}

	// ==================== System Group Control ====================

	/**
	 * Disable a system group. Systems in this group will be skipped during update().
	 * @param groupName The name or reference of the group to disable
	 */
	disableSystemGroup(groupName: Groups | SystemGroupRef): void {
		assertSystemGroup(groupName);
		this._disabledGroups.add(groupName);
	}

	/**
	 * Enable a system group. Systems in this group will run during update().
	 * @param groupName The name or reference of the group to enable
	 */
	enableSystemGroup(groupName: Groups | SystemGroupRef): void {
		assertSystemGroup(groupName);
		this._disabledGroups.delete(groupName);
	}

	/**
	 * Check if a system group is enabled.
	 * @param groupName The name or reference of the group to check
	 * @returns true if the group is enabled (or doesn't exist), false if disabled
	 */
	isSystemGroupEnabled(groupName: Groups | SystemGroupRef): boolean {
		assertSystemGroup(groupName);
		return !this._disabledGroups.has(groupName);
	}

	/**
	 * Get all system labels that belong to a specific group.
	 * @param groupName The name or reference of the group
	 * @returns Array of system labels in the group
	 */
	getSystemsInGroup(groupName: Groups | SystemGroupRef): string[] {
		assertSystemGroup(groupName);
		this._finalizePendingBuilders();
		return this._systems
			.filter(system => typeof groupName === 'string'
				? system.groups?.includes(groupName)
				: system.groupRefs?.includes(groupName))
			.map(system => system.label);
	}

	/**
		* Remove a system by label or reference
		* Calls the system's onDetach method with this ECSpresso instance if defined
		* @param target A system label or the bound reference
		* @returns true if the system was found and removed, false otherwise
	*/
	removeSystem(target: Labels | SystemRef): boolean {
		const system = this._findSystem(target, false);
		if (!system) return false;

		// Validate before detach, unsubscribe, or removing tracking state.
		const remaining = this._systems.filter(current => current !== system);
		const schedule = buildSystemSchedule(remaining);

		// Remove system and clean up per-system tracking
		this._systems = remaining;
		this._forgetSystem(system);
		this._phaseSystems = schedule;
		this._scheduleDirty = false;

		// Publish the removal before user hooks so their schedule edits persist.
		const detachResult = this._detachSystemSafely(system);
		if (detachResult instanceof Promise) {
			this._trackSystemDetach(detachResult, system.label);
			const owner = this._owners.get(system);
			if (owner) {
				owner.pending.add(detachResult);
				const settled = () => owner.pending.delete(detachResult);
				void detachResult.then(settled, settled);
			}
		}

		return true;
	}

	private _detachSystem(system: System<Cfg, any, any>): void | Promise<void> {
		const unsubscribers = this._systemEventUnsubscribers.get(system) ?? [];
		for (const unsubscribe of unsubscribers) {
			unsubscribe();
		}
		this._systemEventUnsubscribers.delete(system);
		return system.onDetach?.(this, this._cleanupControl);
	}

	private _detachSystemSafely(system: System<Cfg, any, any>): void | Promise<void> {
		try {
			return this._detachSystem(system);
		} catch (error) {
			console.error(`onDetach for system "${system.label}" threw:`, error);
			return undefined;
		}
	}

	private _forgetSystem(system: System<Cfg, any, any>): void {
		this._systemLastSeqs.delete(system);
		this._entityEnterTracking.delete(system);
		this._systemsInitialized.delete(system);
	}

	private _initializeSystem(system: (typeof this._systems)[number]): void | Promise<void> {
		if (!system.onInitialize) return;
		const owner = this._owners.get(system);
		if (!owner) return system.onInitialize(this);
		try {
			const result = system.onInitialize(owner.view);
			if (!(result instanceof Promise)) return;
			owner.pending.add(result);
			return result.then(
				() => { owner.pending.delete(result); },
				error => {
					owner.pending.delete(result);
					return this._failedInitialization(owner, error);
				},
			);
		} catch (error) {
			return this._failedInitialization(owner, error);
		}
	}

	private async _failedInitialization(owner: Installation<Cfg>, error: unknown): Promise<never> {
		if (!owner.closing && this._lifecycleState === 'active') {
			try {
				await this._removeInstallation(owner, true);
			} catch (rollbackError) {
				throw new AggregateError([error, rollbackError], 'Plugin initialization and rollback failed');
			}
		}
		throw error;
	}

	private _trackSystemInitialization(result: Promise<void>, label: string): void {
		const pending = result.then(
			() => undefined,
			(error: unknown) => {
				console.error(`onInitialize for system "${label}" rejected:`, error);
			},
		);
		this._pendingSystemInitializations.add(pending);
		pending.then(() => {
			this._pendingSystemInitializations.delete(pending);
		});
	}

	private _trackSystemDetach(result: Promise<void>, label: string): void {
		const pending = result.catch((error: unknown) => {
			console.error(`onDetach for system "${label}" rejected:`, error);
			throw error;
		});
		const operation: SystemDetachOperation = {
			promise: pending,
			trackedByDisposal: false,
		};
		this._pendingSystemDetaches.add(operation);
		pending.then(
			() => this._pendingSystemDetaches.delete(operation),
			(error: unknown) => {
				this._pendingSystemDetaches.delete(operation);
				if (!operation.trackedByDisposal) {
					this._completedSystemDetachErrors.push(error);
				}
			},
		);
	}

	private async _awaitPendingSystemDetaches(errors: unknown[]): Promise<void> {
		const pending = Array.from(this._pendingSystemDetaches);
		pending.forEach(operation => {
			operation.trackedByDisposal = true;
		});
		const results = await Promise.allSettled(pending.map(operation => operation.promise));
		for (const result of results) {
			if (result.status === 'rejected') errors.push(result.reason);
		}
		errors.push(...this._completedSystemDetachErrors);
		this._completedSystemDetachErrors = [];
		this._pendingSystemDetaches.clear();
	}

	private _detachPendingSystems(errors: unknown[]): Promise<void> {
		const finalizers = this._pendingFinalizers;
		this._pendingFinalizers = [];
		const pendingDetaches = finalizers.flatMap(finalize => {
			let system: System<Cfg, any, any>;
			try {
				system = finalize();
			} catch (error) {
				errors.push(error);
				return [];
			}

			try {
				const result = this._detachSystem(system);
				if (result instanceof Promise) {
					return [result.catch((error: unknown) => {
						errors.push(error);
					})];
				}
				return [];
			} catch (error) {
				errors.push(error);
				return [];
			} finally {
				this._forgetSystem(system);
			}
		});

		return Promise.all(pendingDetaches).then(() => undefined);
	}

	private _detachAllSystems(errors: unknown[]): Promise<void> {
		const systems = [...this._systems];
		this._systems = [];
		for (const phase of PHASE_ORDER) {
			this._phaseSystems[phase] = [];
		}

		const pendingDetaches = systems.flatMap(system => {
			try {
				const result = this._detachSystem(system);
				if (result instanceof Promise) {
					return [result.catch((error: unknown) => {
						errors.push(error);
					})];
				}
				return [];
			} catch (error) {
				errors.push(error);
				return [];
			} finally {
				this._forgetSystem(system);
			}
		});

		this._systemEventUnsubscribers.clear();
		return Promise.all(pendingDetaches).then(() => undefined);
	}

	private _runPluginCleanups(errors: unknown[]): void | Promise<void> {
		const plugins = Array.from(this._plugins.values()).reverse();
		this._plugins.clear();
		const cleanups = plugins.flatMap(plugin => {
			plugin.closing = true;
			plugin.cleanupStarted = true;
			return plugin.cleanups.reverse().map(disposer => ({ id: plugin.id, disposer }));
		});

		const runRemaining = (startIndex: number): void | Promise<void> => {
			for (let index = startIndex; index < cleanups.length; index += 1) {
				const cleanup = cleanups[index];
				if (!cleanup) continue;
				try {
					const result = cleanup.disposer(this._cleanupControl);
					if (result instanceof Promise) {
						return result.then(
							() => runRemaining(index + 1),
							(error: unknown) => {
								console.warn(`Plugin '${cleanup.id}' cleanup threw:`, error);
								errors.push(error);
								return runRemaining(index + 1);
							},
						);
					}
				} catch (error) {
					console.warn(`Plugin '${cleanup.id}' cleanup threw:`, error);
					errors.push(error);
				}
			}
		};

		return runRemaining(0);
	}

	/**
		* Internal method to register a system with this ECSpresso instance
		* @internal Used by SystemBuilder - replaces direct private property access
	*/
	_registerSystem(system: System<Cfg, any, any>): void {
		if (this._lifecycleState !== 'active') return;
		this._systems.push(system);
		this._scheduleDirty = true;
		// Initialize the system's last-seen sequence to the current change threshold.
		// Before any update this is 0, so newly added systems see spawn marks.
		// After updates, the threshold is advanced past consumed marks, so
		// systems added later don't see stale marks.
		this._systemLastSeqs.set(system, this._changeThreshold);
		if (!this._batchingRegistrations) {
			this._rebuildPhaseSystems();
		}

		// Precompute auto-mark pairs and pre-resolved index arrays for queries
		// declaring `mutates:` / `changed:`. Hot-path lookups (auto-mark walk,
		// query-with-changed filter) become array indexes instead of per-frame
		// name resolution. Also auto-subscribes `changed:` names to skip marks
		// for components no system consumes.
		const autoMarkPairs: Array<{
			queryName: string;
			mutatesIdx: ReadonlyArray<number>;
			kind: 'list' | 'singleton';
		}> = [];
		const em = this._entityManager;
		const prepareQuery = (queryName: string, query: QueryDefinition<Cfg['components']>, kind: 'list' | 'singleton') => {
			const changed = query.changed;
			if (changed && changed.length > 0) {
				const changedIdx: number[] = [];
				for (let i = 0; i < changed.length; i++) {
					const name = changed[i];
					if (name === undefined) continue;
					em.subscribeChanged(name);
					changedIdx.push(em.getOrAssignComponentIdx(name));
				}
				query._changedIdx = changedIdx;
				this._owners.get(system)?.disconnect.push(() => {
					for (const idx of changedIdx) em.unsubscribeChanged(idx);
				});
			}
			const mutates = query.mutates;
			if (mutates && mutates.length > 0) {
				const mutatesIdx: number[] = [];
				for (let i = 0; i < mutates.length; i++) {
					const name = mutates[i];
					if (name !== undefined) mutatesIdx.push(em.getOrAssignComponentIdx(name));
				}
				query._mutatesIdx = mutatesIdx;
				// setProcessEach handles its own per-entity marking inline to
				// preserve return-value precision; skip it for autoMarkPairs.
				if (!isProcessEachQuery(query)) {
					autoMarkPairs.push({ queryName, mutatesIdx, kind });
				}
			}
		};
		if (system.entityQueries) {
			for (const queryName in system.entityQueries) {
				const query = system.entityQueries[queryName];
				if (query) prepareQuery(queryName, query as QueryDefinition<Cfg['components']>, 'list');
			}
		}
		if (system.entitySingletons) {
			for (const queryName in system.entitySingletons) {
				const query = system.entitySingletons[queryName];
				if (query) prepareQuery(queryName, query as QueryDefinition<Cfg['components']>, 'singleton');
			}
		}
		system._autoMarkPairs = autoMarkPairs.length > 0 ? autoMarkPairs : null;

		// Set up entity enter tracking if the system has onEntityEnter handlers
		if (system.onEntityEnter) {
			const queryMap = new Map<string, Set<number>>();
			for (const queryName in system.onEntityEnter) {
				queryMap.set(queryName, new Set());
			}
			this._entityEnterTracking.set(system, queryMap);
		}

		// Set up event handlers if they exist
		if (system.eventHandlers) {
			const unsubscribers: Array<() => void> = [];
			for (const eventName in system.eventHandlers) {
				const handler = system.eventHandlers[eventName];
				if (handler) {
					const unsubscribe = this._eventBus.subscribe(eventName, (data) => {
						if (!this._isSystemActive(system)) return;
						handler({ data, ecs: this });
					});
					unsubscribers.push(unsubscribe);
				}
			}
			this._systemEventUnsubscribers.set(system, unsubscribers);
		}

		// Late-bound systems fire onInitialize on registration; rejections surface
		// via console.error so async failures aren't silent. Track async work so
		// disposal cannot finish while a late initializer is still running.
		if (this._initializeFired && !this._systemsInitialized.has(system)) {
			this._systemsInitialized.add(system);
			const result = this._initializeSystem(system);
			if (result instanceof Promise) {
				this._trackSystemInitialization(result, system.label);
			}
		}
	}

	/**
		* Check if a resource exists
	*/
	hasResource<K extends keyof Cfg['resources']>(key: K): boolean {
		return this._resourceManager.has(key);
	}

	/**
	 * Get a resource by key. Throws if the resource is not found.
	 * @param key The resource key
	 * @returns The resource value
	 * @throws Error if resource not found
	 * @see tryGetResource — the non-throwing alternative that returns undefined
	 */
	getResource<K extends keyof Cfg['resources']>(key: K): Cfg['resources'][K] {
		if (!this._resourceManager.has(key)) {
			throw new Error(`Resource '${String(key)}' not found. Available resources: [${this.getResourceKeys().map(k => String(k)).join(', ')}]`);
		}

		try {
			return this._resourceManager.get(key, this);
		} catch (error) {
			const owner = this._resourceOwners.get(key);
			if (!owner || owner.closing || this._lifecycleState !== 'active') throw error;
			throw new PluginInstallationError(error, this._removeInstallation(owner, true));
		}
	}

	/**
	 * Try to get a resource by key. Returns undefined if the resource is not found.
	 * Inspired by Bevy's `World::get_resource::<T>()` which returns `Option<&T>`.
	 *
	 * Two overloads:
	 * 1. Known key — full type safety from `ResourceTypes`
	 * 2. String key with explicit type param — for cross-plugin optional dependencies
	 *
	 * @example
	 * ```typescript
	 * // Known key (type inferred from ResourceTypes)
	 * const score = ecs.tryGetResource('score'); // ScoreResource | undefined
	 *
	 * // Cross-plugin optional dependency (caller specifies expected type)
	 * const si = ecs.tryGetResource<SpatialIndex>('spatialIndex') ?? null;
	 * ```
	 */
	tryGetResource<K extends keyof Cfg['resources']>(key: K): Cfg['resources'][K] | undefined;
	tryGetResource<T>(key: unknown extends T ? never : string): T | undefined;
	tryGetResource(key: string): unknown {
		const k = key as keyof Cfg['resources'];
		if (!this._resourceManager.has(k)) return undefined;
		return this.getResource(k);
	}

	/**
		* Add a resource to the ECS instance.
		*
		* - Plain value → stored directly
		* - Function → treated as a factory, called with this ECSpresso instance on first access
		* - `{ factory, dependsOn?, onDispose? }` → factory with dependencies/disposal
		* - `directValue(val)` → stores the value as-is (use to store functions/classes without invoking them)
	*/
	addResource<K extends keyof Cfg['resources']>(
		key: K,
		resource:
			| Cfg['resources'][K]
			| ((ecs: ECSpresso<Cfg, Labels, Groups, AssetGroupNames, ReactiveQueryNames>) => Cfg['resources'][K] | Promise<Cfg['resources'][K]>)
			| ResourceFactoryWithDeps<Cfg['resources'][K], ECSpresso<Cfg, Labels, Groups, AssetGroupNames, ReactiveQueryNames>, keyof Cfg['resources'] & string>
			| ResourceDirectValue<Cfg['resources'][K]>
	): this {
		this._assertActive('register a resource');
		const owner = this._registering;
		if ((owner || this._resourceOwners.has(key)) && this.hasResource(key)) throw new Error(`Resource '${String(key)}' already registered`);
		this._resourceManager.add(key, resource);
		if (owner) this._resourceOwners.set(key, owner);
		else this._resourceOwners.delete(key);
		return this;
	}

	/**
		* Remove a resource from the ECS instance (without calling onDispose)
		* @param key The resource key to remove
		* @returns True if the resource was removed, false if it didn't exist
	*/
	removeResource<K extends keyof Cfg['resources']>(key: K): boolean {
		this._resourceOwners.delete(key);
		return this._resourceManager.remove(key);
	}

	/**
	 * Dispose a single resource, calling its onDispose callback if defined
	 * @param key The resource key to dispose
	 * @returns True if the resource existed and was disposed, false if it didn't exist
	 * External calls wait for an active bulk teardown. An onDispose callback that
	 * needs to initiate owner teardown must use its CleanupControl.
	 */
	async disposeResource<K extends keyof Cfg['resources']>(key: K): Promise<boolean> {
		return this._resourceManager.disposeResource(key, this);
	}

	/**
	 * Dispose all initialized resources in reverse dependency order.
	 * Resources that depend on others are disposed first.
	 * Calls each resource's onDispose callback if defined.
	 * External concurrent calls share the active teardown and partial disposal
	 * operations are completed before dependencies are removed.
	 */
	async disposeResources(): Promise<void> {
		return this._resourceManager.disposeResources(this);
	}

	/**
		* Update an existing resource using an updater function
		* @param key The resource key to update
		* @param updater Function that receives the current resource value and returns the new value
		* @returns This ECSpresso instance for chaining
		* @throws Error if the resource doesn't exist
	*/
	updateResource<K extends keyof Cfg['resources']>(
		key: K,
		updater: (current: Cfg['resources'][K]) => Cfg['resources'][K]
	): this {
		this._assertActive('update a resource');
		const oldValue = this.getResource(key);
		const newValue = updater(oldValue);
		this._resourceManager.add(key, newValue);
		this._resourceManager.notifyChange(key, newValue, oldValue);
		return this;
	}

	/**
		* Set a resource to a plain value.
		* Unlike updateResource, does not require an updater function.
		* @param key The resource key to set
		* @param value The new resource value
		* @returns This ECSpresso instance for chaining
	*/
	setResource<K extends keyof Cfg['resources']>(
		key: K,
		value: Cfg['resources'][K]
	): this {
		this._assertActive('set a resource');
		const oldValue = this.tryGetResource(key);
		this._resourceManager.add(key, value);
		if (oldValue !== undefined) {
			this._resourceManager.notifyChange(key, value, oldValue);
		}
		return this;
	}

	/**
		* Subscribe to changes for a specific resource key.
		* @param key The resource key to watch
		* @param callback Function called with (newValue, oldValue) when the resource changes
		* @returns Unsubscribe function
	*/
	onResourceChange<K extends keyof Cfg['resources']>(
		key: K,
		callback: (newValue: Cfg['resources'][K], oldValue: Cfg['resources'][K]) => void
	): () => void {
		this._assertActive('observe a resource');
		return this._resourceManager.onResourceChange(key, callback);
	}

	/**
		* Whether a resource has active change subscribers.
	*/
	isResourceObserved<K extends keyof Cfg['resources']>(key: K): boolean {
		return this._resourceManager.isObserved(key);
	}

	/**
		* Get all resource keys that are currently registered
		* @returns Array of resource keys
	*/
	getResourceKeys(): Array<keyof Cfg['resources']> {
		return this._resourceManager.getKeys() as Array<keyof Cfg['resources']>;
	}

	/**
		* Check if a resource needs initialization (was added as a factory function)
		* @param key The resource key to check
		* @returns True if the resource needs initialization
	*/
	resourceNeedsInitialization<K extends keyof Cfg['resources']>(key: K): boolean {
		return this._resourceManager.needsInitialization(key);
	}

	/**
		* Get an entity by ID.
		* @param entityId The entity ID
		* @returns The entity, or undefined if it doesn't exist
	*/
	getEntity(entityId: number): Entity<Cfg['components']> | undefined {
		return this._entityManager.getEntity(entityId);
	}

	/**
		* Get a component value from an entity.
		* @param entityId The entity ID
		* @param componentName The component to retrieve
		* @returns The component value, or undefined if the entity doesn't have it
	*/
	getComponent<K extends keyof Cfg['components']>(
		entityId: number,
		componentName: K
	): Cfg['components'][K] | undefined {
		return this._entityManager.getComponent(entityId, componentName);
	}

	/**
		* Add or replace a component on an entity.
		* Triggers component-added callbacks and marks the component as changed.
		* @param entityId The entity ID
		* @param componentName The component to add
		* @param value The component value
	*/
	addComponent<K extends keyof Cfg['components']>(
		entityId: number,
		componentName: K,
		value: Cfg['components'][K]
	): void {
		this._assertActive('add a component');
		this._entityManager.addComponent(entityId, componentName, value);
	}

	/**
		* Add multiple components to an entity at once.
		* @param entityId The entity ID
		* @param components Object with component names as keys and component data as values
	*/
	addComponents<T extends { [K in keyof Cfg['components']]?: Cfg['components'][K] }>(
		entityId: number,
		components: T & Record<Exclude<keyof T, keyof Cfg['components']>, never>
	): void {
		this._assertActive('add components');
		this._entityManager.addComponents(entityId, components);
	}

	/**
		* Remove a component from an entity.
		* Triggers component-removed and dispose callbacks.
		* @param entityId The entity ID
		* @param componentName The component to remove
	*/
	removeComponent<K extends keyof Cfg['components']>(
		entityId: number,
		componentName: K
	): void {
		this._assertActive('remove a component');
		this._entityManager.removeComponent(entityId, componentName);
	}

	/**
		* Check if an entity has a component
	*/
	hasComponent<K extends keyof Cfg['components']>(
		entityId: number,
		componentName: K
	): boolean {
		const component = this._entityManager.getComponent(entityId, componentName);
		return component !== undefined;
	}

	/**
		* Create an entity and add components to it in one call
		* @param components Object with component names as keys and component data as values
		* @returns The created entity with all components added
		*/
	spawn<T extends { [K in keyof Cfg['components']]?: Cfg['components'][K] }>(
		components: T & Record<Exclude<keyof T, keyof Cfg['components']>, never>,
		options?: { scope?: (keyof Cfg['screens'] & string) | null }
	): FilteredEntity<Cfg['components'], keyof T & keyof Cfg['components']> {
		this._assertActive('spawn an entity');
		const entity = this._entityManager.createEntity();
		this._entityManager.addComponents(entity.id, components);
		this._applyScreenScope(entity.id, options);
		return entity as FilteredEntity<Cfg['components'], keyof T & keyof Cfg['components']>;
	}

	/**
	 * Read the active scope hint set by the current screen-gated system tick.
	 * Returns `null` outside any system's process call, or when the active
	 * system is not gated to the current screen.
	 * @internal Used by CommandBuffer to capture intent at queue time.
	 */
	_getActiveScopeHint(): (keyof Cfg['screens'] & string) | null {
		return this._activeScopeHint;
	}

	/**
	 * Tag an entity as scoped to a screen.
	 *
	 * Scope resolution order:
	 *   1. Explicit `options.scope === null` → unscoped (opt-out from hint).
	 *   2. Explicit `options.scope: string` → scope to that screen.
	 *   3. No `scope` provided (or `undefined`) → fall back to active hint set
	 *      by the current screen-gated system tick. Otherwise unscoped.
	 *
	 * The entity is removed when its scoped screen exits.
	 */
	private _applyScreenScope(
		entityId: number,
		options: { scope?: (keyof Cfg['screens'] & string) | null } | undefined,
	): void {
		const screen = options?.scope !== undefined ? options.scope : this._activeScopeHint;
		if (screen === null) return;
		const set = this._screenScopedEntities.get(screen) ?? new Set<number>();
		set.add(entityId);
		this._screenScopedEntities.set(screen, set);
		this._entityScreenScope.set(entityId, screen);
	}

	/**
		* Get all entities with specific components
	*/
	getEntitiesWithQuery<
		WithComponents extends keyof Cfg['components'],
		WithoutComponents extends keyof Cfg['components'] = never
	>(
		withComponents: ReadonlyArray<WithComponents>,
		withoutComponents: ReadonlyArray<WithoutComponents> = [],
		changedComponents?: ReadonlyArray<keyof Cfg['components']>,
		parentHas?: ReadonlyArray<keyof Cfg['components']>,
	): Array<FilteredEntity<Cfg['components'], WithComponents, WithoutComponents>> {
		return this._entityManager.getEntitiesWithQuery(
			withComponents,
			withoutComponents,
			changedComponents,
			changedComponents ? this._changeThreshold : undefined,
			parentHas,
		);
	}

	/**
	 * Get the single entity matching a query. Throws if zero or more than one match.
	 * @param withComponents Components the entity must have
	 * @param withoutComponents Components the entity must not have
	 * @returns The single matching entity
	 * @throws If zero or more than one entity matches
	 */
	getSingleton<
		WithComponents extends keyof Cfg['components'],
		WithoutComponents extends keyof Cfg['components'] = never
	>(
		withComponents: ReadonlyArray<WithComponents>,
		withoutComponents: ReadonlyArray<WithoutComponents> = [],
	): FilteredEntity<Cfg['components'], WithComponents, WithoutComponents> {
		const results = this._entityManager.getEntitiesWithQuery(withComponents, withoutComponents);
		if (results.length === 0) {
			throw new Error(`getSingleton: no entity matches query with=[${String(withComponents)}] without=[${String(withoutComponents)}]`);
		}
		if (results.length > 1) {
			throw new Error(`getSingleton: expected 1 entity but found ${results.length} matching query with=[${String(withComponents)}] without=[${String(withoutComponents)}]`);
		}
		const result = results[0];
		if (!result) throw new Error('getSingleton: unexpected empty result');
		return result;
	}

	/**
	 * Get the single entity matching a query, or undefined if none match.
	 * Throws if more than one entity matches.
	 * @param withComponents Components the entity must have
	 * @param withoutComponents Components the entity must not have
	 * @returns The single matching entity, or undefined if none match
	 * @throws If more than one entity matches
	 */
	tryGetSingleton<
		WithComponents extends keyof Cfg['components'],
		WithoutComponents extends keyof Cfg['components'] = never
	>(
		withComponents: ReadonlyArray<WithComponents>,
		withoutComponents: ReadonlyArray<WithoutComponents> = [],
	): FilteredEntity<Cfg['components'], WithComponents, WithoutComponents> | undefined {
		const results = this._entityManager.getEntitiesWithQuery(withComponents, withoutComponents);
		if (results.length === 0) return undefined;
		if (results.length > 1) {
			throw new Error(`tryGetSingleton: expected 0 or 1 entity but found ${results.length} matching query with=[${String(withComponents)}] without=[${String(withoutComponents)}]`);
		}
		return results[0];
	}

	/**
	 * Remove an entity (and optionally its descendants)
	 * @param entityId Entity ID to remove
	 * @param options Options for removal (cascade: true by default)
	 * @returns true if entity was removed
	 */
	removeEntity(entityId: number, options?: RemoveEntityOptions): boolean {
		return this._entityManager.removeEntity(entityId, options);
	}

	// ==================== Hierarchy Methods ====================

	/**
	 * Create an entity as a child of another entity with initial components
	 * @param parentId The parent entity ID
	 * @param components Initial components to add
	 * @returns The created child entity
	 */
	spawnChild<T extends { [K in keyof Cfg['components']]?: Cfg['components'][K] }>(
		parentId: number,
		components: T & Record<Exclude<keyof T, keyof Cfg['components']>, never>,
		options?: { scope?: (keyof Cfg['screens'] & string) | null }
	): FilteredEntity<Cfg['components'], keyof T & keyof Cfg['components']> {
		this._assertActive('spawn a child entity');
		const entity = this._entityManager.spawnChild(parentId, components);
		this._emitHierarchyChanged(entity.id, null, parentId);
		this._applyScreenScope(entity.id, options);
		return entity;
	}

	/**
	 * Set the parent of an entity
	 * @param childId The entity ID to set as a child
	 * @param parentId The entity ID to set as the parent
	 */
	setParent(childId: number, parentId: number): this {
		this._assertActive('set an entity parent');
		const oldParent = this._entityManager.getParent(childId);
		this._entityManager.setParent(childId, parentId);
		this._emitHierarchyChanged(childId, oldParent, parentId);
		return this;
	}

	/**
	 * Remove the parent relationship for an entity (orphan it)
	 * @param childId The entity ID to orphan
	 * @returns true if a parent was removed, false if entity had no parent
	 */
	removeParent(childId: number): boolean {
		this._assertActive('remove an entity parent');
		const oldParent = this._entityManager.getParent(childId);
		const result = this._entityManager.removeParent(childId);
		if (result) {
			this._emitHierarchyChanged(childId, oldParent, null);
		}
		return result;
	}

	/**
	 * Get the parent of an entity
	 * @param entityId The entity ID to get the parent of
	 * @returns The parent entity ID, or null if no parent
	 */
	getParent(entityId: number): number | null {
		return this._entityManager.getParent(entityId);
	}

	/**
	 * Get all children of an entity in insertion order
	 * @param parentId The parent entity ID
	 * @returns Readonly array of child entity IDs
	 */
	getChildren(parentId: number): readonly number[] {
		return this._entityManager.getChildren(parentId);
	}

	/**
	 * Get a child at a specific index
	 * @param parentId The parent entity ID
	 * @param index The index of the child
	 * @returns The child entity ID, or null if index is out of bounds
	 */
	getChildAt(parentId: number, index: number): number | null {
		return this._entityManager.getChildAt(parentId, index);
	}

	/**
	 * Get the index of a child within its parent's children list
	 * @param parentId The parent entity ID
	 * @param childId The child entity ID to find
	 * @returns The index of the child, or -1 if not found
	 */
	getChildIndex(parentId: number, childId: number): number {
		return this._entityManager.getChildIndex(parentId, childId);
	}

	/**
	 * Get all ancestors of an entity in order [parent, grandparent, ...]
	 * @param entityId The entity ID to get ancestors of
	 * @returns Readonly array of ancestor entity IDs
	 */
	getAncestors(entityId: number): readonly number[] {
		return this._entityManager.getAncestors(entityId);
	}

	/**
	 * Get all descendants of an entity in depth-first order
	 * @param entityId The entity ID to get descendants of
	 * @returns Readonly array of descendant entity IDs
	 */
	getDescendants(entityId: number): readonly number[] {
		return this._entityManager.getDescendants(entityId);
	}

	/**
	 * Get the root ancestor of an entity (topmost parent), or self if no parent
	 * @param entityId The entity ID to get the root of
	 * @returns The root entity ID
	 */
	getRoot(entityId: number): number {
		return this._entityManager.getRoot(entityId);
	}

	/**
	 * Get siblings of an entity (other children of the same parent)
	 * @param entityId The entity ID to get siblings of
	 * @returns Readonly array of sibling entity IDs
	 */
	getSiblings(entityId: number): readonly number[] {
		return this._entityManager.getSiblings(entityId);
	}

	/**
	 * Check if an entity is a descendant of another entity
	 * @param entityId The potential descendant ID
	 * @param ancestorId The potential ancestor ID
	 * @returns true if entityId is a descendant of ancestorId
	 */
	isDescendantOf(entityId: number, ancestorId: number): boolean {
		return this._entityManager.isDescendantOf(entityId, ancestorId);
	}

	/**
	 * Check if an entity is an ancestor of another entity
	 * @param entityId The potential ancestor ID
	 * @param descendantId The potential descendant ID
	 * @returns true if entityId is an ancestor of descendantId
	 */
	isAncestorOf(entityId: number, descendantId: number): boolean {
		return this._entityManager.isAncestorOf(entityId, descendantId);
	}

	/**
	 * Get all root entities (entities that have children but no parent)
	 * @returns Readonly array of root entity IDs
	 */
	getRootEntities(): readonly number[] {
		return this._entityManager.getRootEntities();
	}

	/**
	 * Traverse the hierarchy in parent-first (breadth-first) order.
	 * Parents are guaranteed to be visited before their children.
	 * @param callback Function called for each entity with (entityId, parentId, depth)
	 * @param options Optional traversal options (roots to filter to specific subtrees)
	 */
	forEachInHierarchy(
		callback: (entityId: number, parentId: number | null, depth: number) => void,
		options?: HierarchyIteratorOptions
	): void {
		this._entityManager.forEachInHierarchy(callback, options);
	}

	/**
	 * Generator-based hierarchy traversal in parent-first (breadth-first) order.
	 * Supports early termination via break.
	 * @param options Optional traversal options (roots to filter to specific subtrees)
	 * @yields HierarchyEntry for each entity in parent-first order
	 */
	hierarchyIterator(options?: HierarchyIteratorOptions): Generator<HierarchyEntry, void, unknown> {
		return this._entityManager.hierarchyIterator(options);
	}

	/**
	 * Emit a hierarchy changed event
	 * @internal
	 */
	private _emitHierarchyChanged(entityId: number, oldParent: number | null, newParent: number | null): void {
		// Publish the event - if the user has declared hierarchyChanged in their EventTypes, it will be handled
		type HierarchyEventBus = EventBus<{ hierarchyChanged: { entityId: number; oldParent: number | null; newParent: number | null } }>;
		(this._eventBus as unknown as HierarchyEventBus).publish('hierarchyChanged', { entityId, oldParent, newParent });
	}

	/**
		* Get all installed plugin IDs
	*/
	get installedPlugins(): string[] {
		return Array.from(this._plugins.keys());
	}

	// Getters for the internal managers
	get entityManager() {
		return this._entityManager;
	}

	get eventBus() {
		this._finalizePendingBuilders();
		return this._eventBus;
	}

	/**
	 * Command buffer for queuing deferred structural changes.
	 * Commands are executed automatically at the end of each update() cycle.
	 *
	 * @example
	 * ```typescript
	 * // In a system or event handler
	 * ecs.commands.removeEntity(entityId);
	 * ecs.commands.spawn({ position: { x: 0, y: 0 } });
	 * ```
	 */
	get commands() {
		return this._commandBuffer;
	}

	/**
	 * The current tick number, incremented at the end of each update()
	 */
	get currentTick(): number {
		return this._currentTick;
	}

	/** Number of fixed steps completed by this world, including command playback. */
	get completedFixedSteps(): number {
		return this._completedFixedSteps;
	}

	/**
	 * The current change detection threshold.
	 * During system execution, this is the system's last-seen sequence.
	 * Between updates, this is the global sequence after command buffer playback.
	 * Manual change detection should compare: getChangeSeq(...) > changeThreshold
	 */
	get changeThreshold(): number {
		return this._changeThreshold;
	}

	// ==================== Diagnostics ====================

	/**
	 * Toggle diagnostics timing collection. When enabled, system and phase
	 * timings are recorded each frame. When disabled, timing maps are cleared
	 * and the snapshot is reset. Enabling mid-update starts with the next frame.
	 */
	enableDiagnostics(enabled: boolean): void {
		this._diagnosticsEnabled = enabled;
		if (!enabled) {
			this._diagnosticsFrame = null;
			this._frameWork = undefined;
			this._systemTimings.clear();
			this._phaseTimings = {
				preUpdate: 0, fixedUpdate: 0, update: 0, postUpdate: 0, render: 0,
			};
		}
	}

	/** Last successful measured update. Retained snapshots never change on later frames. */
	get diagnosticsFrame(): DiagnosticsFrame | null {
		return this._diagnosticsFrame;
	}

	get diagnosticsEnabled(): boolean {
		return this._diagnosticsEnabled;
	}

	get systemTimings(): ReadonlyMap<string, number> {
		return this._systemTimings;
	}

	get phaseTimings(): Readonly<Record<SystemPhase, number>> {
		return this._phaseTimings;
	}

	get entityCount(): number {
		return this._entityManager.entityCount;
	}

	/**
	 * Mutate a component in place and automatically mark it as changed.
	 * Throws if the entity does not exist or does not have the component.
	 * @param entityId The entity ID
	 * @param componentName The component to mutate
	 * @param mutator A function that receives the component value for in-place mutation
	 * @returns The mutated component value
	 */
	mutateComponent<K extends keyof Cfg['components']>(
		entityId: number,
		componentName: K,
		mutator: (value: Cfg['components'][K]) => void
	): Cfg['components'][K] {
		this._assertActive('mutate a component');
		const component = this._entityManager.getComponent(entityId, componentName);
		if (component === undefined) {
			throw new Error(`Entity ${entityId} does not have component "${String(componentName)}"`);
		}
		try {
			mutator(component);
			return component;
		} finally {
			if (this._lifecycleState === 'active') this._entityManager.markChanged(entityId, componentName);
		}
	}

	/**
	 * Mark a component as changed on an entity. Recorded iff the component is
	 * subscribed (auto-subscribed by any system's `changed:` filter, or implicit
	 * track-all when no subscription exists). Each recorded call increments a
	 * monotonic sequence; `changed:` queries see the mark once on their next run.
	 */
	markChanged<K extends keyof Cfg['components']>(entityId: number, componentName: K): void {
		this._assertActive('mark a component as changed');
		this._entityManager.markChanged(entityId, componentName);
	}

	// ==================== Component Dispose ====================

	/**
	 * Register a dispose callback for a component type.
	 * Called when a component is removed (explicit removal, entity destruction, or replacement).
	 * Later registrations replace earlier ones for the same component type.
	 * @param componentName The component type to register disposal for
	 * @param callback Function receiving the component value being disposed and the entity ID
	 */
	registerDispose<K extends keyof Cfg['components']>(
		componentName: K,
		callback: (ctx: { value: Cfg['components'][K]; entityId: number }) => void
	): void {
		this._assertActive('register a component disposer');
		const owner = this._registering;
		const callbacks = this._entityManager.getDisposeCallbacks();
		if (owner && callbacks.has(componentName)) throw new Error(`Disposer for '${String(componentName)}' already registered`);
		this._entityManager.registerDispose(componentName, callback);
		if (!owner) return;
		owner.validate.push(() => {
			if (callbacks.get(componentName) === callback && this._entityManager.getEntitiesWithQuery([componentName]).length) {
				throw new Error(`Live '${String(componentName)}' components still need plugin '${owner.id}'`);
			}
		});
		owner.disconnect.push(() => {
			if (callbacks.get(componentName) === callback) this._entityManager.retireDisposer(componentName);
		});
	}

	// ==================== Required Components ====================

	/**
	 * Register a required component relationship.
	 * When an entity gains `trigger`, the `required` component is auto-added
	 * (using `factory` for the default value) if not already present.
	 * Enforced at insertion time (spawn/addComponent) only — removal is unrestricted.
	 * @param trigger The component whose presence triggers auto-addition
	 * @param required The component to auto-add
	 * @param factory Function that creates the default value for the required component
	 */
	registerRequired<
		Trigger extends keyof Cfg['components'],
		Required extends keyof Cfg['components'],
	>(
		trigger: Trigger,
		required: Required,
		factory: (triggerValue: Cfg['components'][Trigger]) => Cfg['components'][Required]
	): void {
		this._assertActive('register a required component');
		if (String(trigger) === String(required)) {
			throw new Error(`Cannot require a component to depend on itself: '${String(trigger)}'`);
		}

		const existing = this._requiredComponents.get(trigger) ?? [];

		if (existing.some(r => r.component === required)) {
			throw new Error(
				`Required component '${String(required)}' already registered for trigger '${String(trigger)}'`
			);
		}

		this._checkRequiredCycle(trigger, required);

		const rule = { component: required, factory: factory as (triggerValue: unknown) => unknown };
		existing.push(rule);
		this._requiredComponents.set(trigger, existing);
		this._registering?.disconnect.push(() => {
			const index = existing.indexOf(rule);
			if (index !== -1) existing.splice(index, 1);
			if (!existing.length) this._requiredComponents.delete(trigger);
		});
	}

	/**
	 * Check for circular dependencies in the required components graph.
	 * @throws Error if adding trigger→newRequired would create a cycle
	 */
	private _checkRequiredCycle(
		trigger: keyof Cfg['components'],
		newRequired: keyof Cfg['components']
	): void {
		checkRequiredCycle(
			trigger,
			newRequired,
			(component) => this._requiredComponents.get(component),
		);
	}

	// ==================== Component Lifecycle Hooks ====================

	/**
	 * Register a callback when a specific component is added to any entity
	 * @param componentName The component key
	 * @param handler Function receiving the new component value and the entity
	 * @returns Unsubscribe function to remove the callback
	 */
	onComponentAdded<K extends keyof Cfg['components']>(
		componentName: K,
		handler: (ctx: { value: Cfg['components'][K]; entity: Entity<Cfg['components']> }) => void
	): () => void {
		this._assertActive('register a component-added handler');
		return this._entityManager.onComponentAdded(componentName, handler);
	}

	/**
	 * Register a callback when a specific component is removed from any entity
	 * @param componentName The component key
	 * @param handler Function receiving the old component value and the entity
	 * @returns Unsubscribe function to remove the callback
	 */
	onComponentRemoved<K extends keyof Cfg['components']>(
		componentName: K,
		handler: (ctx: { value: Cfg['components'][K]; entity: Entity<Cfg['components']> }) => void
	): () => void {
		this._assertActive('register a component-removed handler');
		return this._entityManager.onComponentRemoved(componentName, handler);
	}

	// ==================== Reactive Queries ====================

	/**
	 * Add a reactive query that triggers callbacks when entities enter/exit the query match.
	 * Each reference can have one active binding in this world. Remove it before rebinding.
	 * @param key Query name or an identity from defineReactiveQueryRef()
	 * @param definition Query definition with with/without arrays and onEnter/onExit callbacks
	 */
	addReactiveQuery<
		WithComponents extends keyof Cfg['components'],
		WithoutComponents extends keyof Cfg['components'] = never,
		OptionalComponents extends keyof Cfg['components'] = never,
	>(
		key: ReactiveQueryNames | ReactiveQueryRef,
		definition: ReactiveQueryDefinition<Cfg, WithComponents, WithoutComponents, OptionalComponents, ECSpresso<Cfg, Labels, Groups, AssetGroupNames, ReactiveQueryNames>>
	): void {
		this._assertActive('register a reactive query');
		if (typeof key !== 'string') assertReactiveQueryRef(key);
		const owner = this._registering;
		// Only direct string registrations may replace an existing query.
		if ((owner || typeof key !== 'string') && this._reactiveQueryManager.hasQuery(key)) {
			const name = typeof key === 'string' ? key : key.name;
			throw new Error(`Reactive query '${name}' already registered`);
		}
		if (owner) {
			this._queryOwners.set(key, owner);
			owner.disconnect.push(() => {
				if (this._queryOwners.get(key) === owner) this.removeReactiveQuery(key);
			});
		} else {
			this._queryOwners.delete(key);
		}
		this._reactiveQueryManager.addQuery(key, definition);
	}

	/**
	 * Remove a reactive query by name or its original reference.
	 * @param key Name or reference used for registration
	 * @returns true if the query existed and was removed, false otherwise
	 */
	removeReactiveQuery(key: ReactiveQueryNames | ReactiveQueryRef): boolean {
		if (typeof key !== 'string') assertReactiveQueryRef(key);
		this._queryOwners.delete(key);
		return this._reactiveQueryManager.removeQuery(key);
	}

	// ==================== Event Convenience Methods ====================

	/**
	 * Subscribe to an event (convenience wrapper for eventBus.subscribe)
	 * @param eventType The event type to subscribe to
	 * @param callback The callback to invoke when the event is published
	 * @returns An unsubscribe function
	 */
	on<E extends keyof Cfg['events']>(
		eventType: E,
		callback: (data: Cfg['events'][E]) => void
	): () => void {
		this._assertActive('subscribe to an event');
		return this._eventBus.subscribe(eventType, callback);
	}

	/**
	 * Unsubscribe from an event by callback reference (convenience wrapper for eventBus.unsubscribe)
	 * @param eventType The event type to unsubscribe from
	 * @param callback The callback to remove
	 * @returns true if the callback was found and removed, false otherwise
	 */
	off<E extends keyof Cfg['events']>(
		eventType: E,
		callback: (data: Cfg['events'][E]) => void
	): boolean {
		return this._eventBus.unsubscribe(eventType, callback);
	}

	/**
	 * Register a hook that runs after all systems in update()
	 * @param callback The hook to call after all systems have processed
	 * @returns An unsubscribe function to remove the hook
	 */
	onPostUpdate(
		callback: (ctx: { ecs: ECSpresso<Cfg, Labels, Groups, AssetGroupNames, ReactiveQueryNames>; dt: number }) => void
	): () => void {
		this._assertActive('register a post-update hook');
		this._postUpdateHooks.push(callback);
		return () => {
			const index = this._postUpdateHooks.indexOf(callback);
			if (index !== -1) {
				this._postUpdateHooks.splice(index, 1);
			}
		};
	}

	// ==================== Asset Management ====================

	private requireAssetManager(): AssetManager<Cfg['assets']> {
		if (!this._assetManager) {
			throw new Error('Asset manager not configured. Use withAssets() in builder.');
		}
		return this._assetManager;
	}

	/**
	 * Get a loaded asset by key. Throws if not loaded.
	 */
	getAsset<K extends keyof Cfg['assets']>(key: K): Cfg['assets'][K] {
		return this.requireAssetManager().get(key);
	}

	/**
	 * Get a loaded asset or undefined if not loaded
	 */
	tryGetAsset<K extends keyof Cfg['assets']>(key: K): Cfg['assets'][K] | undefined {
		return this._assetManager?.tryGet(key);
	}

	/**
	 * Get a handle to an asset with status information
	 */
	getAssetHandle<K extends keyof Cfg['assets']>(key: K): AssetHandle<Cfg['assets'][K]> {
		return this.requireAssetManager().getHandle(key);
	}

	/**
	 * Check if an asset is loaded
	 */
	isAssetLoaded<K extends keyof Cfg['assets']>(key: K): boolean {
		return this._assetManager?.isLoaded(key) ?? false;
	}

	/**
	 * Load a single asset
	 */
	async loadAsset<K extends keyof Cfg['assets']>(key: K): Promise<Cfg['assets'][K]> {
		return this.requireAssetManager().loadAsset(key);
	}

	/**
	 * Load all assets in a group
	 */
	async loadAssetGroup(groupName: AssetGroupNames): Promise<void> {
		return this.requireAssetManager().loadAssetGroup(groupName);
	}

	/**
	 * Check if all assets in a group are loaded
	 */
	isAssetGroupLoaded(groupName: AssetGroupNames): boolean {
		return this._assetManager?.isGroupLoaded(groupName) ?? false;
	}

	/**
	 * Get the loading progress of a group (0-1)
	 */
	getAssetGroupProgress(groupName: AssetGroupNames): number {
		return this._assetManager?.getGroupProgress(groupName) ?? 0;
	}

	// ==================== Screen Management ====================

	private requireScreenManager(): ScreenManager<Cfg['screens']> {
		if (!this._screenManager) {
			throw new Error('Screen manager not configured. Use withScreens() in builder.');
		}
		return this._screenManager;
	}

	/**
	 * Transition to a new screen, clearing the stack
	 */
	async setScreen<K extends keyof Cfg['screens']>(
		name: K,
		config: Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? C : never
	): Promise<void> {
		return this.requireScreenManager().setScreen(name, config);
	}

	/**
	 * Push a screen onto the stack (overlay)
	 */
	async pushScreen<K extends keyof Cfg['screens']>(
		name: K,
		config: Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? C : never
	): Promise<void> {
		return this.requireScreenManager().pushScreen(name, config);
	}

	/**
	 * Pop the current screen and return to the previous one
	 */
	async popScreen(): Promise<void> {
		return this.requireScreenManager().popScreen();
	}

	/**
	 * Get the current screen name
	 */
	getCurrentScreen(): keyof Cfg['screens'] | null {
		return this._screenManager?.getCurrentScreen() ?? null;
	}

	/**
	 * Get the current screen config (immutable), narrowed to a specific screen.
	 * Throws if the current screen doesn't match.
	 */
	getScreenConfig<K extends keyof Cfg['screens'] & string>(screen: K): Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? Readonly<C> : never;
	/**
	 * Get the current screen config (immutable).
	 * Returns a union of all possible config types.
	 */
	getScreenConfig(): { [K in keyof Cfg['screens']]: Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? Readonly<C> : never }[keyof Cfg['screens']];
	getScreenConfig(screen?: keyof Cfg['screens'] & string) {
		return this.requireScreenManager().getConfig(screen);
	}

	/**
	 * Get the current screen config narrowed to a specific screen, or undefined if not on that screen.
	 */
	tryGetScreenConfig<K extends keyof Cfg['screens'] & string>(screen: K): (Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? Readonly<C> : never) | undefined;
	/**
	 * Get the current screen config or undefined.
	 * Returns a union of all possible config types, or undefined.
	 */
	tryGetScreenConfig(): { [K in keyof Cfg['screens']]: Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? Readonly<C> : never }[keyof Cfg['screens']] | undefined;
	tryGetScreenConfig(screen?: keyof Cfg['screens'] & string) {
		return this._screenManager?.tryGetConfig(screen) ?? undefined;
	}

	/**
	 * Get the current screen state (mutable), narrowed to a specific screen.
	 * Throws if the current screen doesn't match.
	 */
	getScreenState<K extends keyof Cfg['screens'] & string>(screen: K): Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never;
	/**
	 * Get the current screen state (mutable).
	 * Returns a union of all possible state types.
	 */
	getScreenState(): { [K in keyof Cfg['screens']]: Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never }[keyof Cfg['screens']];
	getScreenState(screen?: keyof Cfg['screens'] & string) {
		return this.requireScreenManager().getState(screen);
	}

	/**
	 * Get the current screen state narrowed to a specific screen, or undefined if not on that screen.
	 */
	tryGetScreenState<K extends keyof Cfg['screens'] & string>(screen: K): (Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never) | undefined;
	/**
	 * Get the current screen state or undefined.
	 * Returns a union of all possible state types, or undefined.
	 */
	tryGetScreenState(): { [K in keyof Cfg['screens']]: Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never }[keyof Cfg['screens']] | undefined;
	tryGetScreenState(screen?: keyof Cfg['screens'] & string) {
		return this._screenManager?.tryGetState(screen) ?? undefined;
	}

	/**
	 * Update the current screen state, narrowed to a specific screen.
	 * Throws if the current screen doesn't match.
	 */
	updateScreenState<K extends keyof Cfg['screens'] & string>(
		screen: K,
		update: Partial<Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never> |
			((current: Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never) => Partial<Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never>)
	): void;
	/**
	 * Update the current screen state.
	 */
	updateScreenState<K extends keyof Cfg['screens']>(
		update: Partial<Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never> |
			((current: Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never) => Partial<Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never>)
	): void;
	updateScreenState(
		screenOrUpdate: unknown,
		maybeUpdate?: unknown,
	): void {
		if (typeof screenOrUpdate === 'string') {
			this.requireScreenManager().updateState(maybeUpdate, screenOrUpdate);
		} else {
			this.requireScreenManager().updateState(screenOrUpdate);
		}
	}

	/**
	 * Check if a screen is the current screen
	 */
	isCurrentScreen(screenName: keyof Cfg['screens']): boolean {
		return this._screenManager?.isCurrent(screenName) ?? false;
	}

	/**
	 * Check if a screen is active (current or in stack)
	 */
	isScreenActive(screenName: keyof Cfg['screens']): boolean {
		return this._screenManager?.isActive(screenName) ?? false;
	}

	/**
	 * Get the screen stack depth
	 */
	getScreenStackDepth(): number {
		return this._screenManager?.getStackDepth() ?? 0;
	}

	/**
	 * Subscribe to the `screenEnter` event for a specific screen. The handler
	 * fires only when that named screen becomes active (via `setScreen` or
	 * `pushScreen`). Multiple handlers can be registered for the same screen
	 * and fire in registration order.
	 *
	 * @returns A disposer function that unregisters the handler.
	 */
	onScreenEnter<K extends keyof Cfg['screens'] & string>(
		name: K,
		handler: (ctx: {
			config: Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? C : never;
			ecs: ECSpresso<Cfg, Labels, Groups, AssetGroupNames, ReactiveQueryNames>;
		}) => void,
	): () => void {
		const bus = this._eventBus as unknown as EventBus<ScreenEvents<keyof Cfg['screens'] & string>>;
		const onEvent = (data: { screen: keyof Cfg['screens'] & string; config: unknown }) => {
			if (data.screen !== name) return;
			handler({
				config: data.config as Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? C : never,
				ecs: this,
			});
		};
		const offEnter = bus.subscribe('screenEnter', onEvent);
		const offPush = bus.subscribe('screenPush', onEvent);
		return () => {
			offEnter();
			offPush();
		};
	}

	/**
	 * Subscribe to the `screenResume` event for a specific screen. The handler
	 * fires only when that named stacked screen becomes current again after an
	 * overlay is popped.
	 *
	 * @returns A disposer function that unregisters the handler.
	 */
	onScreenResume<K extends keyof Cfg['screens'] & string>(
		name: K,
		handler: (ctx: {
			config: Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? C : never;
			state: Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never;
			ecs: ECSpresso<Cfg, Labels, Groups, AssetGroupNames, ReactiveQueryNames>;
		}) => void,
	): () => void {
		const bus = this._eventBus as unknown as EventBus<ScreenEvents<keyof Cfg['screens'] & string>>;
		return bus.subscribe('screenResume', (data) => {
			if (data.screen !== name) return;
			handler({
				config: data.config as Cfg['screens'][K] extends ScreenDefinition<infer C, any> ? C : never,
				state: data.state as Cfg['screens'][K] extends ScreenDefinition<any, infer S> ? S : never,
				ecs: this,
			});
		});
	}

	/**
	 * Subscribe to the `screenExit` event for a specific screen. The handler
	 * fires only when that named screen exits (via `setScreen` away, or
	 * `popScreen` if it was on the stack). Multiple handlers can be registered
	 * for the same screen and fire in registration order.
	 *
	 * @returns A disposer function that unregisters the handler.
	 */
	onScreenExit<K extends keyof Cfg['screens'] & string>(
		name: K,
		handler: (ctx: { ecs: ECSpresso<Cfg, Labels, Groups, AssetGroupNames, ReactiveQueryNames> }) => void,
	): () => void {
		const bus = this._eventBus as unknown as EventBus<ScreenEvents<keyof Cfg['screens'] & string>>;
		return bus.subscribe('screenExit', (data) => {
			if (data.screen !== name) return;
			handler({ ecs: this });
		});
	}

	// ==================== Internal Methods ====================

	/**
	 * Internal method to set the asset manager and drain pending plugin assets
	 * @internal Used by ECSpressoBuilder
	 */
	_setAssetManager(manager: AssetManager<Cfg['assets']>): void {
		this._assetManager = manager;
		for (const [key, definition] of this._pendingPluginAssets) {
			this._assetManager.register(key, definition as any);
		}
		this._pendingPluginAssets = [];
	}

	/**
	 * Internal method to set the screen manager and drain pending plugin screens
	 * @internal Used by ECSpressoBuilder
	 */
	_setScreenManager(manager: ScreenManager<Cfg['screens']>): void {
		this._screenManager = manager;
		for (const [name, definition] of this._pendingPluginScreens) {
			this._screenManager.register(name, definition as any);
		}
		this._pendingPluginScreens = [];
	}

	/** @internal */
	_hasPendingPluginAssets(): boolean {
		return this._pendingPluginAssets.length > 0;
	}

	/** @internal */
	_hasPendingPluginScreens(): boolean {
		return this._pendingPluginScreens.length > 0;
	}

	/**
	 * Internal method to set the fixed timestep interval
	 * @internal Used by ECSpressoBuilder
	 */
	_setFixedDt(dt: number): void {
		this._fixedDt = dt;
	}

	/**
	 * Register an asset definition for deferred registration.
	 * @internal Used by plugins that need to register assets
	 */
	_registerAsset(key: string, definition: AssetDefinition<unknown>): void {
		this._assertActive('register an asset');
		this._pendingPluginAssets.push([key, definition]);
		this._registering?.disconnect.push(() => {
			this._pendingPluginAssets = this._pendingPluginAssets.filter(entry => entry[1] !== definition);
		});
	}

	/**
	 * Register a screen definition for deferred registration.
	 * @internal Used by plugins that need to register screens
	 */
	_registerScreen(name: string, definition: ScreenDefinition<any, any>): void {
		this._assertActive('register a screen');
		this._pendingPluginScreens.push([name, definition]);
		this._registering?.disconnect.push(() => {
			this._pendingPluginScreens = this._pendingPluginScreens.filter(entry => entry[1] !== definition);
		});
	}

	/**
	 * Install a plugin into this ECSpresso instance.
	 * Deduplicates by plugin ID. Composite plugins call this in their install function.
	 *
	 * The overload enforces that the plugin's provided config is compatible with
	 * this world's accumulated config, and that its required config is satisfied.
	 * When a check fails the parameter resolves to a `PluginError<...>` sentinel
	 * whose template-literal message names the failing WorldConfig slot, making
	 * the resulting "not assignable" error self-describing.
	 */
	installPlugin<
		PCfg extends WorldConfig,
		PReq extends WorldConfig = EmptyConfig,
		BL extends string = never,
		BG extends string = never,
		BAG extends string = never,
		BRQ extends string = never,
	>(
		plugin: InstallPluginParam<Cfg, PCfg, PReq, BL, BG, BAG, BRQ>,
	): this;
	installPlugin(
		plugin: Plugin<WorldConfig, WorldConfig, string, string, string, string> | PluginError<string>,
	): this {
		// PluginError is uninhabitable at the value level — the overload only
		// resolves to it when the argument is rejected, so this runtime path
		// always sees a real Plugin.
		return this._installPluginUnchecked(plugin as Plugin<WorldConfig, WorldConfig, string, string, string, string>);
	}

	/**
	 * Install a plugin without enforcing compatibility constraints.
	 * @internal Used by the builder, which has already validated compatibility
	 * at `withPlugin` time via the builder's own constrained overload.
	 */
	_installPluginUnchecked(plugin: Plugin<WorldConfig, WorldConfig, string, string, string, string>): this {
		this._assertActive('install a plugin');
		const parent = this._registering;
		if (this._removingPlugins.has(plugin.id)) {
			throw new Error(`Plugin '${plugin.id}' is still being removed`);
		}
		const existing = this._plugins.get(plugin.id);
		if (existing) {
			if (parent) parent.dependencies.add(plugin.id);
			else existing.independent = true;
			return this;
		}

		for (const id of plugin.dependencies ?? []) {
			if (!this._plugins.has(id)) throw new Error(`Plugin '${plugin.id}' requires '${id}'`);
		}
		const owner: Installation<Cfg> = {
			id: plugin.id, independent: !parent, closing: false, cleanupStarted: false,
			defaults: plugin.systemDefaults as SystemDefaults<Cfg> | undefined,
			dependencies: new Set(plugin.dependencies),
			cleanups: [], disconnect: [], validate: [], pending: new Set(), view: this,
		};
		owner.view = registrationView(this, register => {
			if (owner.closing) throw new Error(`Plugin '${owner.id}' is closing`);
			const previous = this._registering;
			this._registering = owner;
			try {
				return register();
			} finally {
				this._registering = previous;
			}
		}, owner.disconnect);
		this._plugins.set(owner.id, owner);
		try {
			plugin.install(owner.view as unknown as ECSpresso<WorldConfig>, fn => {
				if (owner.cleanupStarted) throw new Error(`Plugin '${owner.id}' cleanup has started`);
				owner.cleanups.push(fn);
			});
			parent?.dependencies.add(plugin.id);
			return this;
		} catch (error) {
			const rollback = this._removingPlugins.get(owner.id)?.completion ?? this._removeInstallation(owner, true);
			if (parent) {
				parent.pending.add(rollback);
				const settled = () => parent.pending.delete(rollback);
				void rollback.then(settled, settled);
			}
			throw new PluginInstallationError(error, rollback);
		}
	}

	/**
	 * Stop the installation's callbacks and await detach, cleanup and resource
	 * release. Reject before removal if a surviving user needs this installation.
	 * Returns false when the plugin is absent. Concurrent calls join teardown.
	 */
	async uninstallPlugin(id: string): Promise<boolean> {
		const pending = this._removingPlugins.get(id);
		if (pending) {
			await pending.completion;
			return true;
		}
		const owner = this._plugins.get(id);
		if (!owner) return false;
		await this._removeInstallation(owner, false);
		return true;
	}

	private _removeInstallation(root: Installation<Cfg>, rollback: boolean): Promise<void> {
		const order = removalOrder(root, this._plugins, rollback);
		const removing = new Set(order);
		const owned = (item: object) => {
			const owner = this._owners.get(item);
			return owner !== undefined && removing.has(owner);
		};
		const systems = this._systems.filter(owned);
		const remaining = this._systems.filter(system => !owned(system));
		const pending = this._pendingFinalizers.filter(finalize => !owned(finalize));
		const keys = this.getResourceKeys().filter(key => {
			const owner = this._resourceOwners.get(key);
			return owner !== undefined && removing.has(owner);
		});
		if (!rollback) {
			for (const { owner } of this._removingPlugins.values()) {
				if (order.some(provider => owner.dependencies.has(provider.id))) {
					throw new Error(`Plugin '${owner.id}' is still being removed and needs its providers`);
				}
			}
			const surviving = [...remaining, ...pending.map(finalize => finalize())];
			buildSystemSchedule(surviving);
			for (const key of keys) {
				if (surviving.some(system => system._resourceKeys?.some(required => required === key))
					|| this.getResourceKeys().some(other => !keys.includes(other)
						&& this._resourceManager.getDependencies(other).some(required => required === key))) {
					throw new Error(`Resource '${String(key)}' is still required`);
				}
			}
		}

		// Publish the barrier before invoking user code, including a cleanup that
		// immediately requests full world disposal.
		const completion = createDeferred<void>();
		for (const owner of order) {
			owner.closing = true;
			this._plugins.delete(owner.id);
			this._removingPlugins.set(owner.id, { owner, completion: completion.promise });
		}
		for (const key of keys) {
			const initializing = this._resourceManager.pendingInitialization(key);
			if (initializing) this._resourceOwners.get(key)?.pending.add(initializing);
		}
		const joined = completion.promise.catch((error: unknown) => {
			this._completedPluginCleanupErrors.push(error);
		});
		this._pendingPluginCleanups.add(joined);
		void joined.then(() => this._pendingPluginCleanups.delete(joined));
		const errors: unknown[] = [];
		for (const finalize of this._pendingFinalizers) {
			if (!owned(finalize)) continue;
			try {
				systems.push(finalize());
			} catch (error) {
				errors.push(error);
			}
		}
		this._pendingFinalizers = pending;
		this._systems = remaining;
		this._scheduleDirty = true;
		for (const system of systems) {
			this._forgetSystem(system);
			for (const off of this._systemEventUnsubscribers.get(system) ?? []) off();
			this._systemEventUnsubscribers.delete(system);
		}
		for (const owner of order) {
			for (const disconnect of owner.disconnect.reverse()) {
				try {
					disconnect();
				} catch (error) {
					errors.push(error);
				}
			}
		}

		const release = async () => {
			for (const owner of order) await this._releasePlugin(owner, systems, errors);
			await this._resourceManager.releaseOwned(keys.filter(key => {
				const owner = this._resourceOwners.get(key);
				return owner !== undefined && removing.has(owner);
			}), errors, this);
			for (const key of keys) {
				const owner = this._resourceOwners.get(key);
				if (owner && removing.has(owner)) this._resourceOwners.delete(key);
			}
			if (errors.length) throw aggregateErrors(errors, `Failed to remove plugin '${root.id}'`);
		};
		void release().finally(() => {
			for (const owner of order) this._removingPlugins.delete(owner.id);
		}).then(completion.resolve, completion.reject);
		return completion.promise;
	}

	private async _releasePlugin(
		owner: Installation<Cfg>,
		systems: typeof this._systems,
		errors: unknown[],
	): Promise<void> {
		if (owner.pending.size) {
			const results = await Promise.allSettled(owner.pending);
			for (const result of results) if (result.status === 'rejected') errors.push(result.reason);
		}
		for (const system of systems) {
			if (this._owners.get(system) !== owner) continue;
			try {
				const result = this._detachSystem(system);
				if (result instanceof Promise) await result;
			} catch (error) {
				errors.push(error);
			}
		}
		owner.cleanupStarted = true;
		for (const cleanup of owner.cleanups.reverse()) {
			try {
				const result = cleanup(this._cleanupControl);
				if (result instanceof Promise) await result;
			} catch (error) {
				errors.push(error);
			}
		}
	}

	/**
	 * Fully dispose this world.
	 *
	 * Disposal is idempotent and concurrent callers share the same completion
	 * promise. The world stops updating and accepting registrations immediately;
	 * asynchronous system and resource cleanup completes before the promise
	 * resolves. Uninitialized lazy resources are not created just to dispose them.
	 * Cleanup callbacks that need to initiate disposal use their supplied
	 * CleanupControl. External concurrent callers await the full teardown barrier.
	 */
	dispose(): Promise<void> {
		if (this._lifecycleState === 'disposed') return Promise.resolve();
		if (this._disposePromise) return this._disposePromise;

		this._lifecycleState = 'disposing';
		this.enableDiagnostics(false);
		this._eventBus.close();
		this._commandBuffer.close();
		this._entityManager.close();
		this._resourceManager.close();
		this._assetManager?.close();
		this._screenManager?.close();

		const deferred = createDeferred<void>();
		this._disposePromise = deferred.promise;
		void this._disposeInternal().then(deferred.resolve, deferred.reject);
		return deferred.promise;
	}

	private async _disposeInternal(): Promise<void> {
		const errors: unknown[] = [];
		const initialization = this._initializePromise;

		// Let in-flight initializers register compensation for work they already
		// started. Keep the synchronous cleanup path when there is no work to drain.
		if (initialization) {
			try {
				await initialization;
			} catch (error) {
				errors.push(error);
			}
		}
		if (this._pendingSystemInitializations.size) {
			await Promise.all(this._pendingSystemInitializations);
			this._pendingSystemInitializations.clear();
		}
		const pendingFactories = this.getResourceKeys().flatMap(key => {
			const pending = this._resourceManager.pendingInitialization(key);
			return pending ? [pending] : [];
		});
		if (pendingFactories.length) await Promise.allSettled(pendingFactories);
		// An uninstall already in progress may still need another plugin's
		// resources or callbacks. Drain it before releasing those providers.
		if (this._pendingPluginCleanups.size) await Promise.all(this._pendingPluginCleanups);
		await this._runPluginCleanups(errors);
		errors.push(...this._completedPluginCleanupErrors);
		this._completedPluginCleanupErrors = [];
		await this._detachPendingSystems(errors);
		await this._detachAllSystems(errors);
		await this._awaitPendingSystemDetaches(errors);

		if (this._screenManager) {
			try {
				await this._screenManager.dispose();
			} catch (error) {
				errors.push(error);
			}
		}

		// Remove entities while lifecycle hooks are still connected so component
		// disposal, reactive-query exits, and screen-scope tracking all run.
		const entityIds = this._entityManager
			.getEntitiesWithQuery()
			.map(entity => entity.id);
		for (const entityId of entityIds) {
			try {
				this._entityManager.removeEntity(entityId);
			} catch (error) {
				errors.push(error);
			}
		}

		try {
			await this._resourceManager.disposeResources(this);
		} catch (error) {
			errors.push(error);
		}
		this._resourceManager.clear();
		this._resourceOwners.clear();
		this._queryOwners.clear();

		if (this._screenExitUnsubscribe) {
			this._screenExitUnsubscribe();
			this._screenExitUnsubscribe = undefined;
		}
		for (const unsubscribe of this._lifecycleUnsubscribers) {
			unsubscribe();
		}
		this._lifecycleUnsubscribers = [];
		this._entityManager.clearRegistrations();
		this._entityManager.clearState();
		this._reactiveQueryManager.clear();
		this._postUpdateHooks = [];
		this._requiredComponents.clear();
		this._screenScopedEntities.clear();
		this._entityScreenScope.clear();
		this._disabledGroups.clear();
		this._pendingPluginAssets = [];
		this._pendingPluginScreens = [];
		this._systemEventUnsubscribers.clear();
		this._assetManager?.clear();
		this._screenManager?.clear();
		this._assetManager = null;
		this._screenManager = null;
		this._eventBus.clear();
		this._commandBuffer.clear();
		this._lifecycleState = 'disposed';

		if (errors.length > 0) {
			throw aggregateErrors(errors, 'World disposal failed');
		}
	}

	/**
	 * Call a helper factory with this world instance, inferring the full world type.
	 * Eliminates the need for a separate `type ECS = typeof ecs` ceremony.
	 *
	 * @example
	 * ```typescript
	 * const helpers = ecs.getHelpers(createStateMachineHelpers);
	 * ```
	 */
	getHelpers<H>(factory: (world: this) => H): H {
		return factory(this);
	}
}
