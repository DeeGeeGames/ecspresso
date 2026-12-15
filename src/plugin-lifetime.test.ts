import { describe, expect, test } from 'bun:test';
import ECSpresso, { definePlugin, PluginInstallationError } from './index';

describe('installation ownership', () => {
	test('async initialization and retry leave one listener, query and system, preserving independent registrations', async () => {
		const renderer = { frames: 0 };
		const listeners = new Set<() => void>();
		const calls: string[] = [];
		let fail = true;
		const shared = definePlugin('shared').install(world => {
			world.addSystem('shared').setProcess(() => calls.push('shared'));
		});
		const plugin = definePlugin('renderer')
			.withResourceTypes<{ renderer: typeof renderer }>()
			.withComponentTypes<{ mesh: boolean }>()
			.withEventTypes<{ paint: void }>()
			.install((world, cleanup) => {
				world.installPlugin(shared);
				world.addResource('renderer', renderer);
				world.addSystem('draw')
					.setProcess(() => { renderer.frames++; })
					.setEventHandlers({ paint: () => calls.push('paint') })
					.setOnInitialize(async ecs => {
						await Promise.resolve();
						const listener = () => calls.push('resize');
						listeners.add(listener);
						cleanup(() => { listeners.delete(listener); });
						ecs.addReactiveQuery('meshes', { with: ['mesh'], onEnter: () => calls.push('enter') });
						ecs.eventBus.subscribe('paint', () => calls.push('listener'));
						if (fail) throw new Error('failed to initialize');
					})
					.setOnDetach(ecs => {
						expect(ecs.getResource('renderer')).toBe(renderer);
						calls.push('detach');
					});
			});
		const world = ECSpresso.create().withPlugin(shared).withPlugin(plugin).build();
		await expect(world.initialize()).rejects.toThrow('failed to initialize');
		expect(world.installedPlugins).toEqual(['shared']);
		expect(listeners.size).toBe(0);
		expect(world.tryGetResource('renderer')).toBeUndefined();
		world.eventBus.publish('paint');
		world.update(0);
		expect(calls).toEqual(['detach', 'shared']);
		fail = false;
		world.installPlugin(plugin);
		await world.initialize();
		expect(listeners.size).toBe(1);
		world.spawn({ mesh: true });
		world.eventBus.publish('paint');
		world.update(0);
		expect(calls).toEqual(['detach', 'shared', 'enter', 'paint', 'listener', 'shared']);
		expect(renderer.frames).toBe(1);
		await expect(world.uninstallPlugin('shared')).rejects.toThrow('requires');
		await world.uninstallPlugin('renderer');
		world.spawn({ mesh: true });
		world.eventBus.publish('paint');
		world.update(0);
		expect(calls.slice(6)).toEqual(['detach', 'shared']);
		expect(renderer.frames).toBe(1);
		expect(listeners.size).toBe(0);
		expect(() => world.getResource('renderer')).toThrow('not found');
		await world.dispose();
	});

	test('failed installation isolates pending systems, drains cleanup before retry and leaves no nested plugin', async () => {
		const gate = Promise.withResolvers<void>();
		let attempts = 0;
		let ticks = 0;
		const nested = definePlugin('nested').install(world => {
			world.addSystem('nested').setProcess(() => { ticks++; });
		});
		const plugin = definePlugin('temporary').install((world, cleanup) => {
			attempts++;
			world.installPlugin(nested);
			world.addSystem('tick').setProcess(() => { ticks++; });
			cleanup(() => gate.promise);
			if (attempts === 1) throw new Error('partial');
		});
		const world = ECSpresso.create().build();
		await world.initialize();
		try {
			world.installPlugin(plugin);
			throw new Error('Expected the installer to throw');
		} catch (error) {
			if (!(error instanceof PluginInstallationError)) throw error;
			expect(error.message).toBe('partial');
			expect(world.installedPlugins).toEqual([]);
			expect(() => world.installPlugin(plugin)).toThrow('still being removed');
			world.update(0);
			expect(ticks).toBe(0);
			gate.resolve();
			await error.rollback;
		}
		world.installPlugin(plugin);
		world.update(0);
		expect(ticks).toBe(2);
		expect(attempts).toBe(2);
		await world.uninstallPlugin('temporary');
		expect(world.installedPlugins).toEqual([]);
		await world.dispose();
	});

	test('builder failure releases earlier installations and exposes cleanup errors', async () => {
		const calls: string[] = [];
		const first = definePlugin('first').install((_world, cleanup) => {
			cleanup(() => { calls.push('first'); });
		});
		const broken = definePlugin('broken').install((_world, cleanup) => {
			cleanup(async () => {
				await Promise.resolve();
				calls.push('broken');
				throw new Error('release failed');
			});
			throw new Error('build failed');
		});
		try {
			ECSpresso.create().withPlugin(first).withPlugin(broken).build();
			throw new Error('Expected a build failure');
		} catch (error) {
			if (!(error instanceof PluginInstallationError)) throw error;
			expect(error.message).toBe('build failed');
			await expect(error.rollback).rejects.toThrow('release failed');
		}
		expect(calls.toSorted()).toEqual(['broken', 'first']);
	});

	test('live component and pending resource users block removal before any detach', async () => {
		let disposed = 0;
		let removed = 0;
		const plugin = definePlugin('objects')
			.withComponentTypes<{ box: boolean; mesh: number }>()
			.withResourceTypes<{ scene: number }>()
			.install(world => {
				world.registerRequired('box', 'mesh', () => 1);
				world.registerDispose('mesh', () => { disposed++; });
				world.onComponentRemoved('mesh', () => { removed++; });
				world.addResource('scene', 2);
			});
		const world = ECSpresso.create().withPlugin(plugin).build();
		const box = world.spawn({ box: true });
		await expect(world.uninstallPlugin('objects')).rejects.toThrow('Live');
		world.removeEntity(box.id);
		expect(disposed).toBe(1);
		expect(removed).toBe(1);
		world.addSystem('reader').withResources(['scene']).setProcess(() => {});
		await expect(world.uninstallPlugin('objects')).rejects.toThrow('still required');
		expect(world.getResource('scene')).toBe(2);
		world.removeSystem('reader');
		await world.uninstallPlugin('objects');
		const plain = world.spawn({ box: true });
		expect(world.hasComponent(plain.id, 'mesh')).toBe(false);
		world.removeEntity(world.spawn({ mesh: 2 }).id);
		expect(disposed).toBe(1);
		expect(removed).toBe(1);
		await world.dispose();
	});

	test('nested rollback joins async compensation before the outer retry', async () => {
		const gate = Promise.withResolvers<void>();
		let released = false;
		const nested = definePlugin('inner').install((_world, cleanup) => {
			cleanup(async () => {
				await gate.promise;
				released = true;
				throw new Error('child release');
			});
			throw new Error('child install');
		});
		const plugin = definePlugin('outer').install(world => { world.installPlugin(nested); });
		const world = ECSpresso.create().build();
		try {
			world.installPlugin(plugin);
			throw new Error('Expected a nested failure');
		} catch (error) {
			if (!(error instanceof PluginInstallationError)) throw error;
			expect(error.message).toBe('child install');
			gate.resolve();
			await expect(error.rollback).rejects.toThrow('child release');
			expect(released).toBe(true);
		}
	});

	test('rejected provider initialization removes runtime dependents before retry', async () => {
		let ticks = 0;
		const provider = definePlugin('provider').install(world => {
			world.addSystem('load').setOnInitialize(async () => { throw new Error('load'); });
		});
		const user = definePlugin('user').requires('provider').install(world => {
			world.addSystem('dependent').setProcess(() => { ticks++; });
		});
		const world = ECSpresso.create().withPlugin(provider).withPlugin(user).build();
		await expect(world.initialize()).rejects.toThrow('load');
		world.update(0);
		expect(world.installedPlugins).toEqual([]);
		expect(ticks).toBe(0);
		await world.dispose();
	});

	test.each(['dispose', 'uninstall'])('drains suspended initialization before %s seals cleanup', async mode => {
		const started = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<void>();
		let live = 0;
		const plugin = definePlugin('suspended').install((world, cleanup) => {
			world.addSystem('load').setOnInitialize(async () => {
				started.resolve();
				await gate.promise;
				live++;
				cleanup(() => { live--; });
			});
		});
		const world = ECSpresso.create().withPlugin(plugin).build();
		const init = world.initialize();
		await started.promise;
		const removal = mode === 'dispose' ? world.dispose() : world.uninstallPlugin('suspended');
		gate.resolve();
		await Promise.all([init, removal]);
		expect(live).toBe(0);
		await world.dispose();
	});

	test('pending detach holds a provider through dependent cleanup and prevents resource replacement', async () => {
		const gate = Promise.withResolvers<void>();
		const released: number[] = [];
		const provider = definePlugin('provider').withResourceTypes<{ item: number }>().install(world => {
			world.addResource('item', {
				factory: () => 1,
				onDispose: value => { released.push(value); },
			});
		});
		const consumer = definePlugin('consumer').requires('provider').install(world => {
			world.addSystem('view').setOnDetach(async () => {
				await gate.promise;
				released.push(0);
			});
		});
		const world = ECSpresso.create().withPlugin(provider).withPlugin(consumer).build();
		await world.initialize();
		expect(() => world.addResource('item', 99)).toThrow('already registered');
		world.removeSystem('view');
		const removal = world.uninstallPlugin('consumer');
		await expect(world.uninstallPlugin('provider')).rejects.toThrow('still being removed');
		expect(released).toEqual([]);
		gate.resolve();
		await removal;
		await world.uninstallPlugin('provider');
		await world.dispose();
		expect(released).toEqual([0, 1]);
	});

	test('world disposal waits for a departing user before releasing its provider', async () => {
		const gate = Promise.withResolvers<void>();
		const order: string[] = [];
		const provider = definePlugin('provider').install((_world, cleanup) => {
			cleanup(() => { order.push('provider'); });
		});
		const user = definePlugin('user').requires('provider').install((_world, cleanup) => {
			cleanup(async () => {
				await gate.promise;
				order.push('user');
			});
		});
		const world = ECSpresso.create().withPlugin(provider).withPlugin(user).build();
		const removal = world.uninstallPlugin('user');
		const disposal = world.dispose();
		gate.resolve();
		await Promise.all([removal, disposal]);
		expect(order).toEqual(['user', 'provider']);
	});

	test.each([true, false])('restores the change tracking default after the final reader leaves (track all = %s)', async trackAll => {
		function reader(id: string) {
			return definePlugin(id).withComponentTypes<{ x: number; y: number }>().install(world => {
				world.addSystem(id).setProcessEach({ with: ['x'], changed: ['x'] }, () => {});
			});
		}
		const builder = ECSpresso.create().withPlugin(reader('first')).withPlugin(reader('second'));
		if (!trackAll) builder.disableChangeTracking();
		const world = builder.build();
		const { id } = world.spawn({ x: 1, y: 2 });
		world.update(0);
		await world.uninstallPlugin('first');
		world.markChanged(id, 'x');
		expect(world.getEntitiesWithQuery(['x'], [], ['x'])).toHaveLength(1);
		world.update(0);
		await world.uninstallPlugin('second');
		world.markChanged(id, 'x');
		world.markChanged(id, 'y');
		expect(world.getEntitiesWithQuery(['x'], [], ['x'])).toHaveLength(trackAll ? 1 : 0);
		expect(world.getEntitiesWithQuery(['y'], [], ['y'])).toHaveLength(trackAll ? 1 : 0);
		await world.dispose();
	});

	test('lazy factory failure leaves only a one-shot disposer for existing values', async () => {
		const released: number[] = [];
		const plugin = definePlugin('lazy')
			.withComponentTypes<{ handle: number }>()
			.withResourceTypes<{ session: number }>()
			.install(world => {
				world.registerDispose('handle', ({ value }) => { released.push(value); });
				world.addResource('session', () => { throw new Error('open failed'); });
			});
		const world = ECSpresso.create().withPlugin(plugin).build();
		const entity = world.spawn({ handle: 10 });
		try {
			world.getResource('session');
			throw new Error('Expected lazy failure');
		} catch (error) {
			if (!(error instanceof PluginInstallationError)) throw error;
			await error.rollback;
		}
		expect(world.installedPlugins).toEqual([]);
		world.addComponent(entity.id, 'handle', 20);
		world.removeEntity(entity.id);
		expect(released).toEqual([10]);
		await world.dispose();
	});
});
