import type { PluginCleanup } from './plugin';
import type { WorldConfig } from './type-utils';
import type { SystemDefaults } from './system-registrar';
import type ECSpresso from './ecspresso';

/** A synchronous installation failed. Wait for rollback before retrying. */
export class PluginInstallationError extends Error {
	constructor(cause: unknown, readonly rollback: Promise<void>) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = 'PluginInstallationError';
		// A caller can handle the synchronous failure without observing rollback.
		void rollback.catch(() => undefined);
	}
}

/** One instance per installation, even if the same ID is reinstalled. */
export interface Installation<Cfg extends WorldConfig> {
	readonly id: string;
	readonly defaults?: SystemDefaults<Cfg>;
	readonly dependencies: Set<string>;
	readonly cleanups: PluginCleanup[];
	readonly disconnect: Array<() => void>;
	readonly validate: Array<() => void>;
	readonly pending: Set<Promise<void>>;
	independent: boolean;
	closing: boolean;
	cleanupStarted: boolean;
	view: ECSpresso<Cfg>;
}

/** Include exclusively nested installations, but leave independently installed
 * and shared dependencies alive. Always release users before providers. */
export function removalOrder<Cfg extends WorldConfig>(
	root: Installation<Cfg>,
	installed: ReadonlyMap<string, Installation<Cfg>>,
	rollback: boolean,
): Installation<Cfg>[] {
	const order: Installation<Cfg>[] = [];
	const removing = new Set<string>();
	function collect(plugin: Installation<Cfg>): void {
		if (removing.has(plugin.id)) return;
		removing.add(plugin.id);
		if (rollback) {
			// A failed provider cannot stay installed. Retire its users first.
			for (const user of installed.values()) {
				if (user.dependencies.has(plugin.id)) collect(user);
			}
		}
		order.push(plugin);
	}
	collect(root);
	for (const plugin of order) {
		for (const id of plugin.dependencies) {
			const dependency = installed.get(id);
			if (!dependency || dependency.independent || removing.has(id)) continue;
			if (Array.from(installed.values()).some(other =>
				!removing.has(other.id) && other.dependencies.has(id))) continue;
			removing.add(id);
			order.push(dependency);
		}
	}
	if (!rollback) {
		for (const plugin of installed.values()) {
			if (removing.has(plugin.id)) continue;
			for (const id of plugin.dependencies) {
				if (removing.has(id)) throw new Error(`Plugin '${plugin.id}' still requires '${id}'`);
			}
		}
		for (const plugin of order) {
			for (const validate of plugin.validate) validate();
		}
	}
	return order;
}

// Only registration calls enter a scope. Never leave an ambient owner set
// across await, or make normal world/system callbacks allocate per update.
const registrations = new Set([
	'addSystem', 'systemScope', 'installPlugin', 'addResource', 'registerDispose',
	'registerRequired', 'addReactiveQuery', '_registerScreen', '_registerAsset',
]);
const subscriptions = new Set([
	'on', 'onPostUpdate', 'onResourceChange', 'onComponentAdded', 'onComponentRemoved',
	'onScreenEnter', 'onScreenResume', 'onScreenExit', 'subscribe', 'once',
	'onAfterComponentAdded', 'onAfterComponentRemoved', 'onAfterEntityMutated',
	'onBeforeEntityRemoved', 'onAfterParentChanged',
]);

/** A stable per-installation receiver for captured references and async hooks.
 * Bind normal methods once to the real receiver so private state and hot-path
 * calls are unchanged. Only registration methods need wrappers. */
export function registrationView<T extends object>(
	target: T,
	run: (register: () => unknown) => unknown,
	disconnect: Array<() => void>,
	world: object = target,
): T {
	const cache = new Map<PropertyKey, unknown>();
	return new Proxy(target, {
		get(object, key, receiver): unknown {
			if (cache.has(key)) {
				// Reading the bus also finalizes newly added system builders.
				if (key === 'eventBus') Reflect.get(object, key);
				return cache.get(key);
			}
			const source = key === 'registerDispose' ? world : object;
			const member: unknown = Reflect.get(source, key);
			if ((key === 'eventBus' || key === 'entityManager') && member && typeof member === 'object') {
				const view = registrationView(member, run, disconnect, world);
				cache.set(key, view);
				return view;
			}
			if (typeof member !== 'function') return member;
			const subscribed = typeof key === 'string' && subscriptions.has(key);
			const scoped = subscribed || (typeof key === 'string' && registrations.has(key));
			const method = scoped ? function(...args: unknown[]) {
				return run(() => {
					const result: unknown = Reflect.apply(member, source, args);
					if (subscribed && typeof result === 'function') disconnect.push(() => result());
					return result === object ? receiver : result;
				});
			} : member.bind(object);
			cache.set(key, method);
			return method;
		},
	});
}
