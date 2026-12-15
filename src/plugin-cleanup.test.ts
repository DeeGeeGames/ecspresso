import { expect, describe, test } from 'bun:test';
import ECSpresso from './ecspresso';
import { definePlugin } from './plugin';

describe('Plugin cleanup registry', () => {
	test('onCleanup runs registered fns in reverse order on uninstallPlugin', async () => {
		const calls: string[] = [];

		const plugin = definePlugin('cleanup-order')
			.install((_world, onCleanup) => {
				onCleanup(() => calls.push('first'));
				onCleanup(() => calls.push('second'));
				onCleanup(() => calls.push('third'));
			});

		const world = ECSpresso.create().withPlugin(plugin).build();

		expect(world.installedPlugins).toContain('cleanup-order');
		const removed = await world.uninstallPlugin('cleanup-order');
		expect(removed).toBe(true);
		expect(calls).toEqual(['third', 'second', 'first']);
		expect(world.installedPlugins).not.toContain('cleanup-order');
	});

	test('uninstallPlugin returns false for a plugin that is not installed', async () => {
		const world = ECSpresso.create().build();
		expect(await world.uninstallPlugin('nonexistent')).toBe(false);
	});

	test('uninstallPlugin is idempotent after the first successful call', async () => {
		const calls: string[] = [];

		const plugin = definePlugin('idempotent')
			.install((_world, onCleanup) => {
				onCleanup(() => calls.push('ran'));
			});

		const world = ECSpresso.create().withPlugin(plugin).build();

		expect(await world.uninstallPlugin('idempotent')).toBe(true);
		expect(await world.uninstallPlugin('idempotent')).toBe(false);
		expect(calls).toEqual(['ran']);
	});

	test('dispose runs cleanups for all plugins in reverse install order', async () => {
		const calls: string[] = [];

		const pluginA = definePlugin('a')
			.install((_world, onCleanup) => {
				onCleanup(() => calls.push('a-cleanup'));
			});
		const pluginB = definePlugin('b')
			.install((_world, onCleanup) => {
				onCleanup(() => calls.push('b-cleanup'));
			});
		const pluginC = definePlugin('c')
			.install((_world, onCleanup) => {
				onCleanup(() => calls.push('c-cleanup'));
			});

		const world = ECSpresso.create()
			.withPlugin(pluginA)
			.withPlugin(pluginB)
			.withPlugin(pluginC)
			.build();

		const disposal = world.dispose();

		expect(calls).toEqual(['c-cleanup', 'b-cleanup', 'a-cleanup']);
		expect(world.installedPlugins).toEqual([]);
		await disposal;
	});

	test('reinstall after uninstall re-runs install (and registers fresh cleanups)', async () => {
		const calls: string[] = [];

		const plugin = definePlugin('reinstallable')
			.install((_world, onCleanup) => {
				calls.push('install');
				onCleanup(() => calls.push('cleanup'));
			});

		const world = ECSpresso.create().withPlugin(plugin).build();
		expect(calls).toEqual(['install']);

		await world.uninstallPlugin('reinstallable');
		expect(calls).toEqual(['install', 'cleanup']);

		world.installPlugin(plugin);
		expect(calls).toEqual(['install', 'cleanup', 'install']);

		await world.uninstallPlugin('reinstallable');
		expect(calls).toEqual(['install', 'cleanup', 'install', 'cleanup']);
	});

	test('a cleanup that throws does not prevent later cleanups from running', async () => {
		const calls: string[] = [];
		const plugin = definePlugin('throwing')
			.install((_world, onCleanup) => {
				onCleanup(() => calls.push('first'));
				onCleanup(() => { throw new Error('boom'); });
				onCleanup(() => calls.push('third'));
			});

		const world = ECSpresso.create().withPlugin(plugin).build();
		await expect(world.uninstallPlugin('throwing')).rejects.toThrow('boom');
		expect(calls).toEqual(['third', 'first']);
	});

	test('one-arg install (no onCleanup) still type-checks and installs cleanly', async () => {
		// Backward-compat path: existing plugins do not declare the second param.
		const plugin = definePlugin('legacy')
			.withResourceTypes<{ marker: { v: number } }>()
			.install((world) => {
				world.addResource('marker', { v: 1 });
			});

		const world = ECSpresso.create().withPlugin(plugin).build();
		expect(world.installedPlugins).toContain('legacy');
		expect(await world.uninstallPlugin('legacy')).toBe(true);
	});

	test('plugins with no registered cleanups still uninstall successfully', async () => {
		const plugin = definePlugin('no-cleanups')
			.install((_world, _onCleanup) => {});

		const world = ECSpresso.create().withPlugin(plugin).build();
		expect(await world.uninstallPlugin('no-cleanups')).toBe(true);
		expect(world.installedPlugins).not.toContain('no-cleanups');
	});
});
