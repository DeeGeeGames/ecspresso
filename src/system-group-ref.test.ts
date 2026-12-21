import { expect, test } from 'bun:test';
import ECSpresso, { definePlugin, defineReactiveQueryRef, defineSystemGroupRef, defineSystemRef } from './index';
import { createTimer, createTimerPlugin, type TimerPluginOptions } from './plugins/scripting/timers';
import { createPhysics2DPlugin } from './plugins/physics/physics2D';
import { createTransformPlugin } from './plugins/spatial/transform';

test('one reference gates application and plugin systems per world, independently of same-name groups', async () => {
	const gameplay = defineSystemGroupRef('gameplay');
	const other = defineSystemGroupRef('gameplay');
	const plugin = createTimerPlugin<'wave'>({ systemGroup: gameplay });
	const world = ECSpresso.create().withPlugin(plugin).build();
	const alias = world;
	const second = ECSpresso.create().withPlugin(plugin).build();
	const runs: string[] = [];
	const timer = createTimer<'wave'>(1);
	world.spawn({ timers: { wave: timer } });
	world.addSystem('combat').inGroup(gameplay).setProcess(() => runs.push('combat'));
	world.addSystem('separate').inGroup(other).setProcess(() => runs.push('separate'));
	world.addSystem('named').inGroup('gameplay').setProcess(() => runs.push('named'));
	await world.initialize();
	world.enableDiagnostics(true);
	alias.disableSystemGroup(gameplay);
	expect(alias.getSystemsInGroup(gameplay)).toEqual(['timer-update', 'combat']);
	expect(second.isSystemGroupEnabled(gameplay)).toBe(true);
	expect(world.isSystemGroupEnabled(other)).toBe(true);
	world.update(0.25);
	expect(runs).toEqual(['separate', 'named']);
	expect(timer.elapsed).toBe(0);
	expect(world.diagnosticsFrame?.disabledGroups).toEqual(['gameplay']);
	world.enableSystemGroup(gameplay);
	world.update(0.25);
	expect(runs).toEqual(['separate', 'named', 'combat', 'separate', 'named']);
	expect(timer.elapsed).toBe(0.25);
	expect(world.diagnosticsFrame?.systems.find(s => s.label === 'combat')?.groups).toEqual(['gameplay']);
	expect(() => world.disableSystemGroup({ ...gameplay })).toThrow('defineSystemGroupRef');
	expect(() => world.addSystem('invalid').inGroup({ ...gameplay })).toThrow('defineSystemGroupRef');
	await world.dispose();
	await second.dispose();
});

// Compile the consumer contract without executing the deliberately invalid operations.
function checkGroupInference(maybe?: 'play', token?: ReturnType<typeof defineSystemGroupRef>) {
	const group = defineSystemGroupRef('gameplay');
	const custom = ECSpresso.create().withPlugin(createTimerPlugin({ systemGroup: 'gameplay' })).build();
	custom.disableSystemGroup('gameplay');
	// @ts-expect-error A custom group replaces the default.
	custom.disableSystemGroup('timers');
	// @ts-expect-error The generic alone cannot configure the runtime group.
	createTimerPlugin<'wave', 'gameplay'>();
	// @ts-expect-error Neither can an options object missing the override.
	createTimerPlugin<'wave', 'gameplay'>({ priority: 2 });
	createTimerPlugin<'wave', 'gameplay'>({ systemGroup: 'gameplay' });
	const mixed = ECSpresso.create().withPlugin(createTransformPlugin())
		.withPlugin(createTimerPlugin({ systemGroup: group }))
		.withPlugin(createPhysics2DPlugin({ systemGroup: 'sim', collisionSystemGroup: group }))
		.build();
	mixed.disableSystemGroup('transform');
	mixed.disableSystemGroup('sim');
	mixed.disableSystemGroup(group);
	// @ts-expect-error Reference names do not become checked strings or widen other plugins.
	mixed.enableSystemGroup('gameplay');
	// @ts-expect-error A system reference cannot act as a group.
	mixed.getSystemsInGroup(defineSystemRef('sim'));
	const options: TimerPluginOptions<'play'> = { systemGroup: 'play' };
	const reusable = ECSpresso.create().withPlugin(createTimerPlugin(options)).build();
	reusable.enableSystemGroup('play');
	// @ts-expect-error An optional field in a reusable options object cannot erase typo checks.
	reusable.enableSystemGroup('plaay');
	const optional = ECSpresso.create()
		.withPlugin(createTransformPlugin())
		.withPlugin(createTimerPlugin({ systemGroup: maybe }))
		.withPlugin(createPhysics2DPlugin({ systemGroup: token, collisionSystemGroup: undefined }))
		.withPlugin(definePlugin('shared').withGroups('named', group).install(() => {}))
		.build();
	optional.disableSystemGroup('play');
	optional.disableSystemGroup('timers');
	optional.disableSystemGroup('physics2D');
	optional.disableSystemGroup('named');
	// @ts-expect-error An optional override adds its fallback without widening to arbitrary strings.
	optional.disableSystemGroup('typo');
}
void checkGroupInference;

function checkPluginAndCallbackNames() {
	const plugin = definePlugin('tracker')
		.withEventTypes<{ tick: number }>()
		.withGroups('simulation')
		.withLabels('advance')
		.withReactiveQueryNames('tracked')
		.install(world => {
			world.addSystem('advance').inGroup('simulation');
			// @ts-expect-error A declared label also constrains registration inside the installer.
			world.addSystem('advnace');
			// @ts-expect-error Scoped registrations use the same group contract.
			world.systemScope({}).addSystem('advance').inGroup('simulaton');
			// @ts-expect-error Registration has to match the declared query.
			world.addReactiveQuery('trackde', { with: [] });
		});
	const world = ECSpresso.create().withPlugin(plugin)
		.withResource('counter', ecs => {
			ecs.enableSystemGroup('simulation');
			// @ts-expect-error Resource factories retain names from preceding plugins.
			ecs.removeSystem('advnace');
			return 0;
		})
		.withScreens(screens => screens.add('play', {
			initialState: () => ({}),
			onEnter: ({ ecs }) => {
				// @ts-expect-error Screen configuration retains names from preceding plugins.
				ecs.removeReactiveQuery('trakced');
			},
		}))
		.build();
	world.addResource('counter', ecs => {
		// @ts-expect-error Built-world factories have the same group checks.
		ecs.enableSystemGroup('simulaton');
		return 1;
	});
	const combat = defineSystemRef('combat');
	const gameplay = defineSystemGroupRef('gameplay');
	const query = defineReactiveQueryRef('nearby');
	world.systemScope({}).addSystem(combat).inGroup(gameplay)
		.setOnInitialize(ecs => {
			ecs.addReactiveQuery(query, { with: [], onEnter: ({ ecs }) => {
				// @ts-expect-error A nested query callback retains the world's group names.
				ecs.disableSystemGroup('gameplay');
			} });
			// @ts-expect-error The query reference's name is only for diagnostics.
			ecs.removeReactiveQuery('nearby');
		})
		.setEventHandlers({ tick: ({ ecs }) => {
			ecs.disableSystemGroup(gameplay);
			// @ts-expect-error Event handlers preserve the checked group union.
			ecs.enableSystemGroup('simulaton');
		} })
		.setProcess(({ ecs }) => {
			ecs.updateSystemPriority(combat, 1);
			ecs.updateSystemPhase('advance', 'postUpdate');
			// @ts-expect-error String controls in callbacks match the built world.
			ecs.removeSystem('combat');
		});
	world.onPostUpdate(({ ecs }) => {
		ecs.removeReactiveQuery(query);
		// @ts-expect-error Post-update hooks retain the same query names.
		ecs.removeReactiveQuery('trakced');
	});
}
void checkPluginAndCallbackNames;
