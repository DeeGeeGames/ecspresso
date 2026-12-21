import { expect, test } from 'bun:test';
import ECSpresso, {
	definePlugin, defineReactiveQueryRef, defineSystemRef, PluginInstallationError, type ReactiveQueryRef,
} from './index';

test('application query references coexist with checked plugin names and retain component inference', async () => {
	const observed: number[] = [];
	const plugin = definePlugin('tracker')
		.withComponentTypes<{ value: number }>()
		.withReactiveQueryNames<'tracked'>()
		.install(world => {
			world.addReactiveQuery('tracked', { with: ['value'], onEnter: () => observed.push(0) });
		});
	const world = ECSpresso.create().withPlugin(plugin).build();
	const alias = world;
	const query: ReactiveQueryRef = defineReactiveQueryRef('tracked');
	await world.initialize();
	world.addReactiveQuery(query, {
		with: ['value'],
		onEnter: ({ entity }) => observed.push(entity.components.value),
	});
	world.spawn({ value: 1 });
	expect(alias.removeReactiveQuery(defineReactiveQueryRef('tracked'))).toBe(false);
	expect(alias.removeReactiveQuery('tracked')).toBe(true);
	world.spawn({ value: 2 });
	expect(alias.removeReactiveQuery(query)).toBe(true);
	world.spawn({ value: 3 });
	expect(observed).toEqual([0, 1, 2]);
	await world.dispose();

	function rejectInvalidKeys(): void {
		// @ts-expect-error Adding a reference must preserve the plugin's string union.
		world.addReactiveQuery('trakced', { with: ['value'] });
		// @ts-expect-error Only the original string spelling is valid for removal.
		world.removeReactiveQuery('trakced');
		// @ts-expect-error System and reactive query references are distinct.
		world.removeReactiveQuery(defineSystemRef('tracked'));
		// @ts-expect-error Query references do not widen component keys.
		world.addReactiveQuery(query, { with: ['missing'] });
	}
	void rejectInvalidKeys;
});

test('query tokens bind independently per world and reject untrusted lookalikes', async () => {
	const query = defineReactiveQueryRef('shared');
	const first = ECSpresso.create().build();
	const second = ECSpresso.create().build();
	first.addReactiveQuery(query, { with: [] });
	second.addReactiveQuery(query, { with: [] });
	expect(Object.isFrozen(query)).toBe(true);
	const copy = { ...query };
	expect(() => first.addReactiveQuery(copy, { with: [] })).toThrow('defineReactiveQueryRef');
	expect(() => first.removeReactiveQuery(copy)).toThrow('defineReactiveQueryRef');
	expect(first.removeReactiveQuery(query)).toBe(true);
	expect(second.removeReactiveQuery(query)).toBe(true);
	await first.dispose();
	await second.dispose();
});

test('a duplicate query rolls back only the failed installation and cleanup respects rebinding', async () => {
	const first = defineReactiveQueryRef('same');
	const second = defineReactiveQueryRef('same');
	const plugin = definePlugin('queries').install(world => {
		world.addReactiveQuery(first, { with: [] });
		world.addReactiveQuery(second, { with: [] });
	});
	const world = ECSpresso.create().build();
	world.addReactiveQuery(second, { with: [] });
	try {
		world.installPlugin(plugin);
		throw new Error('Expected duplicate registration to fail');
	} catch (error) {
		if (!(error instanceof PluginInstallationError)) throw error;
		expect(error.message).toContain('already registered');
		await error.rollback;
	}
	expect(world.removeReactiveQuery(first)).toBe(false);
	expect(world.removeReactiveQuery(second)).toBe(true);

	world.installPlugin(plugin);
	expect(() => world.addReactiveQuery(first, { with: [] })).toThrow('already registered');
	expect(world.removeReactiveQuery(second)).toBe(true);
	world.addReactiveQuery(second, { with: [] });
	await world.uninstallPlugin('queries');
	expect(world.removeReactiveQuery(first)).toBe(false);
	expect(world.removeReactiveQuery(second)).toBe(true);
	await world.dispose();
});
