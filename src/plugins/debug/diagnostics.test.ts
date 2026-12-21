import { describe, test, expect } from 'bun:test';
import ECSpresso, { defineSystemRef } from '../../index';
import type { WorldConfigFrom } from '../../type-utils';
import {
	createDiagnosticsPlugin,
	type DiagnosticsData,
} from './diagnostics';

// ==================== Test Helpers ====================

interface TestComponents {
	position: { x: number; y: number };
	health: { current: number };
}

interface TestEvents {}
interface TestResources {}

function createTestEcs() {
	return ECSpresso
		.create<WorldConfigFrom<TestComponents, TestEvents, TestResources>>()
		.withPlugin(createDiagnosticsPlugin())
		.build();
}

function getDiagnostics(ecs: { getResource(key: 'diagnostics'): DiagnosticsData }): DiagnosticsData {
	return ecs.getResource('diagnostics');
}

// ==================== Tests ====================

describe('Diagnostics Plugin', () => {
	test('plugin installs and provides diagnostics resource', async () => {
		const ecs = createTestEcs();
		await ecs.initialize();

		const d = getDiagnostics(ecs);
		expect(d).toBeDefined();
		expect(d.fps).toBe(0);
		expect(d.entityCount).toBe(0);
		expect(d.averageFrameTime).toBe(0);
	});

	test('onInitialize enables diagnostics', async () => {
		const ecs = createTestEcs();
		expect(ecs.diagnosticsEnabled).toBe(false);

		await ecs.initialize();
		expect(ecs.diagnosticsEnabled).toBe(true);
	});

	test('enableTimingOnInit: false does not enable diagnostics', async () => {
		const ecs = ECSpresso
			.create<WorldConfigFrom<TestComponents, TestEvents, TestResources>>()
			.withPlugin(createDiagnosticsPlugin({ enableTimingOnInit: false }))
			.build();

		await ecs.initialize();
		expect(ecs.diagnosticsEnabled).toBe(false);
	});

	test('onDetach disables diagnostics', async () => {
		const ecs = createTestEcs();
		await ecs.initialize();
		expect(ecs.diagnosticsEnabled).toBe(true);

		ecs.removeSystem('diagnostics-collect');
		expect(ecs.diagnosticsEnabled).toBe(false);
	});

	test('entity count reflects spawns and removals', async () => {
		const ecs = createTestEcs();
		await ecs.initialize();

		ecs.spawn({ position: { x: 0, y: 0 } });
		ecs.spawn({ position: { x: 1, y: 1 } });
		const e3 = ecs.spawn({ health: { current: 100 } });

		ecs.update(1 / 60);

		expect(getDiagnostics(ecs).entityCount).toBe(3);

		ecs.removeEntity(e3.id);
		ecs.update(1 / 60);

		expect(getDiagnostics(ecs).entityCount).toBe(2);
	});

	test('FPS converges after N frames at constant dt', async () => {
		const ecs = createTestEcs();
		await ecs.initialize();

		// Simulate 120 frames at 60fps
		for (let i = 0; i < 120; i++) {
			ecs.update(1 / 60);
		}

		const d = getDiagnostics(ecs);
		// FPS is computed from performance.now() timestamps, not dt,
		// so it reflects real wall-clock time. We just check it's a positive number.
		expect(d.fps).toBeGreaterThan(0);
		expect(d.averageFrameTime).toBeGreaterThan(0);
	});

	test('system timings map is populated when diagnostics enabled', async () => {
		const ecs = ECSpresso
			.create<WorldConfigFrom<TestComponents, TestEvents, TestResources>>()
			.withPlugin(createDiagnosticsPlugin())
			.build();

		// Add a system that does work
		ecs.addSystem('test-system')
			.inPhase('update')
			.setProcess(() => {
				// Simulate some work
				let sum = 0;
				for (let i = 0; i < 1000; i++) sum += i;
			});

		await ecs.initialize();
		ecs.update(1 / 60);

		const timings = ecs.systemTimings;
		expect(timings.has('test-system')).toBe(true);
		expect(timings.has('diagnostics-collect')).toBe(true);
		expect(timings.get('test-system')).toBeGreaterThanOrEqual(0);
	});

	test('system timings map is empty when diagnostics disabled', async () => {
		const ecs = createTestEcs();
		await ecs.initialize();

		// Run a frame to populate timings
		ecs.update(1 / 60);
		expect(ecs.systemTimings.size).toBeGreaterThan(0);

		// Disable diagnostics
		ecs.enableDiagnostics(false);
		expect(ecs.systemTimings.size).toBe(0);
	});

	test('phase timings are populated when diagnostics enabled', async () => {
		const ecs = ECSpresso
			.create<WorldConfigFrom<TestComponents, TestEvents, TestResources>>()
			.withPlugin(createDiagnosticsPlugin())
			.build();

		ecs.addSystem('pre-system')
			.inPhase('preUpdate')
			.setProcess(() => {});

		await ecs.initialize();
		ecs.update(1 / 60);

		const phases = ecs.phaseTimings;
		// All phases should have non-negative values
		expect(phases.preUpdate).toBeGreaterThanOrEqual(0);
		expect(phases.fixedUpdate).toBeGreaterThanOrEqual(0);
		expect(phases.update).toBeGreaterThanOrEqual(0);
		expect(phases.postUpdate).toBeGreaterThanOrEqual(0);
		expect(phases.render).toBeGreaterThanOrEqual(0);
	});

	test('phase timings are zero when diagnostics disabled', async () => {
		const ecs = createTestEcs();
		// Don't initialize (so diagnostics won't auto-enable)
		// Instead, manually test the disabled state
		ecs.update(1 / 60);

		const phases = ecs.phaseTimings;
		expect(phases.preUpdate).toBe(0);
		expect(phases.update).toBe(0);
		expect(phases.render).toBe(0);
	});

	test('disabling system group stops resource updates', async () => {
		const ecs = createTestEcs();
		await ecs.initialize();

		ecs.spawn({ position: { x: 0, y: 0 } });
		ecs.update(1 / 60);
		expect(getDiagnostics(ecs).entityCount).toBe(1);

		// Disable the diagnostics group
		ecs.disableSystemGroup('diagnostics');

		// Spawn more entities, update, but diagnostics should not be collected
		ecs.spawn({ position: { x: 1, y: 1 } });
		ecs.spawn({ position: { x: 2, y: 2 } });
		ecs.update(1 / 60);

		// Entity count in diagnostics should still show 1 from the last update
		expect(getDiagnostics(ecs).entityCount).toBe(1);

		// Re-enable and verify it catches up
		ecs.enableSystemGroup('diagnostics');
		ecs.update(1 / 60);
		expect(getDiagnostics(ecs).entityCount).toBe(3);
	});

	test('entityCount getter on ECSpresso delegates to entity manager', async () => {
		const ecs = createTestEcs();
		await ecs.initialize();

		expect(ecs.entityCount).toBe(0);

		ecs.spawn({ position: { x: 0, y: 0 } });
		expect(ecs.entityCount).toBe(1);

		const e2 = ecs.spawn({ health: { current: 50 } });
		expect(ecs.entityCount).toBe(2);

		ecs.removeEntity(e2.id);
		expect(ecs.entityCount).toBe(1);
	});

	test('custom fpsSampleCount works', async () => {
		const ecs = ECSpresso
			.create<WorldConfigFrom<TestComponents, TestEvents, TestResources>>()
			.withPlugin(createDiagnosticsPlugin({ fpsSampleCount: 10 }))
			.build();

		await ecs.initialize();

		// Run 20 frames
		for (let i = 0; i < 20; i++) {
			ecs.update(1 / 60);
		}

		const d = getDiagnostics(ecs);
		expect(d.fps).toBeGreaterThan(0);
	});

	test('custom system group name', async () => {
		const ecs = ECSpresso
			.create<WorldConfigFrom<TestComponents, TestEvents, TestResources>>()
			.withPlugin(createDiagnosticsPlugin({ systemGroup: 'debug' }))
			.build();

		await ecs.initialize();

		expect(ecs.getSystemsInGroup('debug')).toContain('diagnostics-collect');
		// @ts-expect-error The custom group replaces the default at compile time and at runtime.
		expect(ecs.getSystemsInGroup('diagnostics')).not.toContain('diagnostics-collect');
	});

	test('diagnostics resource reflects system timings from ecs', async () => {
		const ecs = createTestEcs();
		await ecs.initialize();

		ecs.update(1 / 60);

		const d = getDiagnostics(ecs);
		// The diagnostics resource should contain the same timings as the ecs
		expect(d.systemTimings).toBe(ecs.systemTimings);
		expect(d.phaseTimings).toBe(ecs.phaseTimings);
	});
});

test('reused diagnostics plugin isolates resources and frame history', async () => {
	const plugin = createDiagnosticsPlugin({ fpsSampleCount: 3 });
	const a = ECSpresso.create().withPlugin(plugin).build();
	const b = ECSpresso.create().withPlugin(plugin).build();
	await a.initialize();
	await b.initialize();
	a.spawn({});
	a.update(0.016);
	a.update(0.016);
	const dataA = a.getResource('diagnostics');
	const dataB = b.getResource('diagnostics');
	expect(dataA).not.toBe(dataB);
	expect(dataA.entityCount).toBe(1);
	expect(dataB.entityCount).toBe(0);
	b.update(0.016);
	expect(dataB.fps).toBe(0);
	expect(dataA.entityCount).toBe(1);
	await a.dispose();
	await b.dispose();
});

test('completed frames aggregate catch-up work, including final playback and filtered marks', async () => {
	const world = ECSpresso.create()
		.withComponentTypes<TestComponents>()
		.withEventTypes<{ moved: void; unheard: void }>()
		.withScreens(screens => screens.add('game', { initialState: () => ({}) }))
		.withFixedTimestep(1 / 8)
		.disableChangeTracking()
		.build();
	world.addSystem('move').inGroup('play').inPhase('fixedUpdate')
		.addQuery('items', { with: ['position', 'health'], mutates: ['position', 'health'] })
		.setProcess(({ ecs }) => {
			ecs.eventBus.publish('moved');
			ecs.eventBus.publish('unheard');
		});
	world.addSystem('observe').addQuery('changed', { with: ['position'], changed: ['position'] })
		.setProcess(() => {});
	world.eventBus.subscribe('moved', () => {});
	world.eventBus.once('moved', () => {});
	await world.initialize();
	await world.setScreen('game', {});
	world.spawn({ position: { x: 0, y: 0 }, health: { current: 1 } });
	const obsolete = world.spawn({});
	world.addSystem('last').inPhase('render').setProcess(({ ecs }) => {
		ecs.commands.removeEntity(obsolete.id);
		ecs.commands.spawn({});
	});
	world.enableDiagnostics(true);
	world.update(3 / 8);
	const first = world.diagnosticsFrame;
	expect(first).toMatchObject({
		tick: 1, screen: 'game', fixedSteps: 3, remainingTime: 0, discardedTime: 0,
		queries: 4, rows: 4, changeMarks: 3, publications: 6, handlers: 4,
		created: 1, removed: 1, entityCount: 2,
	});
	expect(first?.systems[0]).toMatchObject({ label: 'move', phase: 'fixedUpdate', groups: ['play'], calls: 3 });
	expect(first?.systems.at(-1)?.label).toBe('last');
	expect(first?.systems[0]?.totalMs).toBeGreaterThanOrEqual(world.systemTimings.get('move') ?? Infinity);
	world.update(1 / 16);
	expect(world.diagnosticsFrame).toMatchObject({ fixedSteps: 0, remainingTime: 1 / 16, removed: 0 });
	expect(world.diagnosticsFrame?.systems.map(item => item.label)).toEqual(['last']);
	world.disableSystemGroup('play');
	world.update(5 / 4);
	expect(world.diagnosticsFrame).toMatchObject({
		disabledGroups: ['play'], fixedSteps: 8, remainingTime: 0, discardedTime: 5 / 16,
		changeMarks: 0, rows: 0, publications: 0, handlers: 0,
	});
	expect(first?.systems[0]?.calls).toBe(3);
	expect(first?.entityCount).toBe(2);
	await world.dispose();
	expect(world.diagnosticsFrame).toBeNull();
});

test('failed frames do not publish or leak counts across reset or worlds', async () => {
	const a = ECSpresso.create().withFixedTimestep(1 / 8).build();
	const b = ECSpresso.create().build();
	a.enableDiagnostics(true);
	a.update(0);
	const complete = a.diagnosticsFrame;
	a.addSystem('fail').inPhase('render').setProcess(() => {
		a.spawn({});
		throw new Error('failed draw');
	});
	expect(() => a.update(1 / 8)).toThrow('failed draw');
	expect(a.diagnosticsFrame).toBe(complete);
	a.removeSystem('fail');
	a.update(0);
	expect(a.diagnosticsFrame).toMatchObject({ created: 0, fixedSteps: 0 });
	a.enableDiagnostics(false);
	a.update(3 / 8);
	expect(a.diagnosticsFrame).toBeNull();
	a.enableDiagnostics(true);
	a.update(1 / 8);
	expect(a.diagnosticsFrame?.fixedSteps).toBe(1);
	b.update(0);
	expect(b.diagnosticsFrame).toBeNull();
	await Promise.all([a.dispose(), b.dispose()]);
});

test('collection follows resource replacement and reports the phase that actually ran', async () => {
	const world = ECSpresso.create().withPlugin(createDiagnosticsPlugin()).withFixedTimestep(1 / 8).build();
	const move = defineSystemRef('move');
	world.addSystem('reschedule').inPhase('preUpdate').setProcess(({ ecs }) => {
		ecs.updateSystemPhase(move, 'render');
	});
	world.addSystem(move).inPhase('fixedUpdate').setProcess(() => {});
	await world.initialize();
	const original = world.getResource('diagnostics');
	world.updateResource('diagnostics', data => ({ ...data }));
	world.spawn({});
	world.update(3 / 8);
	expect(world.getResource('diagnostics').entityCount).toBe(1);
	expect(original.entityCount).toBe(0);
	expect(world.diagnosticsFrame?.systems.find(s => s.label === 'move')).toMatchObject({ phase: 'fixedUpdate', calls: 3 });
	world.update(0);
	expect(world.diagnosticsFrame?.systems.find(s => s.label === 'move')).toMatchObject({ phase: 'render', calls: 1 });
	await world.dispose();
});
