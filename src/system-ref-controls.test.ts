import { expect, test } from 'bun:test';
import ECSpresso, { defineSystemRef, type SystemRegistrarOf } from './index';
import { createTimerPlugin, timerSystems } from './plugins/scripting/timers';

function withTimers() {
	return ECSpresso.create().withPlugin(createTimerPlugin()).build();
}

function rejectInvalidTargets(world: ReturnType<typeof withTimers>) {
	// @ts-expect-error Adding reference support must preserve plugin string checks.
	world.removeSystem('timer-udpate');
	// @ts-expect-error Ordering controls require the same checked labels.
	world.updateSystemPriority('timer-udpate', 1);
	// @ts-expect-error A diagnostic name alone cannot identify a binding.
	world.updateSystemPhase({ name: 'combat' }, 'render');
}
void rejectInvalidTargets;

test('an existing alias controls application references independently of identical names and plugin labels', async () => {
	const world = withTimers();
	const alias = world;
	const combat = defineSystemRef('combat');
	const other = defineSystemRef('combat');
	const registrar: SystemRegistrarOf<typeof world> = world.systemScope({ phase: 'postUpdate' });
	const runs: string[] = [];
	world.addSystem(other).setProcess(() => runs.push('other'));
	registrar.addSystem(combat).inGroup('timers').setProcess(() => runs.push('combat'));

	expect(alias.updateSystemPriority(combat, 10)).toBe(true);
	expect(world.getSystemsInGroup('timers')).toEqual(['timer-update', 'combat']);
	world.update(0);
	expect(alias.updateSystemPhase(combat, 'update')).toBe(true);
	world.update(0);
	expect(runs).toEqual(['other', 'combat', 'combat', 'other']);
	runs.length = 0;
	expect(alias.removeSystem(combat)).toBe(true);
	expect(world.removeSystem(combat)).toBe(false);
	expect(world.removeSystem('timer-update')).toBe(true);
	world.update(0);
	expect(runs).toEqual(['other']);
	await world.dispose();
});

test('reference controls preserve scheduling constraints and detach the selected binding just once', async () => {
	const world = withTimers();
	const consumer = defineSystemRef('consumer');
	const events: string[] = [];
	world.addSystem('private').withRef(consumer).after(timerSystems.update)
		.setProcess(() => events.push('run'))
		.setOnDetach(() => { events.push('detach'); });
	expect(() => world.updateSystemPhase(timerSystems.update, 'render')).toThrow('contradicts fixed phase order');
	expect(() => world.removeSystem(timerSystems.update)).toThrow('unbound system');
	world.update(0);
	expect(world.removeSystem(consumer)).toBe(true);
	expect(world.removeSystem(timerSystems.update)).toBe(true);
	await world.dispose();
	expect(events).toEqual(['run', 'detach']);
});

test('ambiguous reference removal leaves both systems available for repair by label', async () => {
	const world = ECSpresso.create().build();
	const ref = defineSystemRef('duplicate');
	const detached: string[] = [];
	world.addSystem('first').withRef(ref).setOnDetach(() => { detached.push('first'); });
	world.addSystem('second').withRef(ref).setOnDetach(() => { detached.push('second'); });
	expect(() => world.removeSystem(ref)).toThrow('bound to both');
	expect(detached).toEqual([]);
	expect(world.removeSystem('second')).toBe(true);
	expect(world.removeSystem(ref)).toBe(true);
	await world.dispose();
	expect(detached).toEqual(['second', 'first']);
});

test('untyped forged controls fail before finalizing pending systems', async () => {
	const world = ECSpresso.create().build();
	await world.initialize();
	let initialized = false;
	const ref = defineSystemRef('control');
	const forged = { ...ref };
	world.addSystem(ref).setOnInitialize(() => { initialized = true; });
	expect(() => world.addSystem(forged)).toThrow('defineSystemRef');
	expect(() => world.updateSystemPriority(forged, 1)).toThrow('defineSystemRef');
	expect(() => world.removeSystem(forged)).toThrow('defineSystemRef');
	expect(initialized).toBe(false);
	world.update(0);
	expect(initialized).toBe(true);
	await world.dispose();
});
