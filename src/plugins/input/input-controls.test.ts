import { expect, test } from 'bun:test';
import ECSpresso from '../../ecspresso';
import { createInputPlugin, inputControls } from './input';

function key(target: EventTarget, type: 'keydown' | 'keyup', key: string, code = '', repeat = false) {
	const event = Object.assign(new Event(type, { cancelable: true }), { key, code, repeat });
	target.dispatchEvent(event);
	return event;
}

test('physical and logical keys share an activation and release the original key across modifier changes', async () => {
	const target = new EventTarget();
	const world = ECSpresso.create().withPlugin(createInputPlugin({
		target,
		actions: { jump: { codes: ['KeyW'], keys: ['z'] } },
		players: { one: { jump: { codes: ['KeyW'] } } },
		preventDefaultKeys: ['z'],
		preventDefaultCodes: ['KeyW'],
		shouldPreventDefault: event => event.type === 'keyup',
	})).build();
	await world.initialize();
	const input = world.getResource('inputState');
	const player = input.player('one');
	expect(key(target, 'keydown', 'z', 'KeyW').defaultPrevented).toBe(false);
	world.update(0);
	expect(input.keyboard.isDown('z')).toBe(true);
	expect(input.actions.justActivated('jump')).toBe(true);
	expect(player?.actions.justActivated('jump')).toBe(true);
	key(target, 'keydown', 'Z', 'KeyW', true);
	player?.setActionMap({ jump: { codes: ['KeyA'] } });
	world.update(0);
	expect(player?.actions.justDeactivated('jump')).toBe(true);
	expect(input.actions.justActivated('jump')).toBe(false);
	expect(key(target, 'keyup', 'Z', 'KeyW').defaultPrevented).toBe(true);
	world.update(0);
	expect(input.keyboard.justReleased('z')).toBe(true);
	expect(input.actions.justDeactivated('jump')).toBe(true);

	player?.setActionMap({ jump: { codes: ['KeyW'] } });
	key(target, 'keydown', 'z');
	world.update(0);
	expect(input.actions.justActivated('jump')).toBe(true);
	expect(player?.actions.isActive('jump')).toBe(false);
	target.dispatchEvent(new Event('blur'));
	expect(input.keyboard.isDown('z')).toBe(false);
	expect(input.actions.isActive('jump')).toBe(false);
	inputControls(input).reset();
	key(target, 'keyup', 'z');
	world.update(0);
	expect(input.keyboard.justReleased('z')).toBe(false);
	if (false) {
		// @ts-expect-error Logical characters are not physical codes.
		input.setActionMap({ jump: { codes: ['w'] } });
		// @ts-expect-error A physical binding must be a list of locations.
		player?.setActionMap({ jump: { codes: 'KeyW' } });
		// @ts-expect-error Physical bindings preserve literal action inference.
		input.actions.isActive('walk');
	}
	await world.dispose();
});

function pointer(target: EventTarget, type: string, pointerId: number, clientX = 0, clientY = 0) {
	target.dispatchEvent(Object.assign(new Event(type), {
		pointerId, pointerType: 'touch', clientX, clientY, button: 0,
	}));
}

test('independent contacts retain event-time coordinates, end once and support ID reuse', async () => {
	const target = new EventTarget();
	const plugin = createInputPlugin({
		target, capturePointers: true, actions: { fire: { pointerButtons: [0] } },
		coordinateTransform: (x, y) => ({ x: x - 2, y: y * 2 }),
	});
	const world = ECSpresso.create().withPlugin(plugin).build();
	await world.initialize();
	const input = world.getResource('inputState');
	const controls = inputControls(input);
	pointer(target, 'pointerdown', 8, 8, 2);
	pointer(target, 'pointerdown', 9, 9, 2);
	world.update(0);
	expect(controls.contacts.get(8)).toEqual({
		pointerId: 8, pointerType: 'touch', position: { x: 6, y: 4 }, buttons: [0],
	});
	pointer(target, 'pointerup', 8, 10, 3);
	pointer(target, 'lostpointercapture', 8);
	pointer(target, 'pointermove', 9, 11, 4);
	world.update(0);
	expect(controls.pointerTransitions).toEqual([{
		pointerId: 8, pointerType: 'touch', type: 'up', position: { x: 8, y: 6 }, button: 0,
	}]);
	expect(controls.contacts.get(9)?.position).toEqual({ x: 9, y: 8 });
	expect(input.pointer.justReleased(0)).toBe(false);
	expect(input.actions.isActive('fire')).toBe(true);
	pointer(target, 'lostpointercapture', 9);
	pointer(target, 'pointercancel', 9);
	pointer(target, 'pointerdown', 8, 13, 5);
	pointer(target, 'pointercancel', 8, 13, 5);
	world.update(0);
	expect(controls.pointerTransitions.map(t => [t.pointerId, t.type, t.position.x])).toEqual([
		[9, 'cancel', 9], [8, 'down', 11], [8, 'cancel', 11],
	]);
	expect(input.pointer.justReleased(0)).toBe(true);
	expect(input.actions.justDeactivated('fire')).toBe(true);
	expect(controls.contacts.size).toBe(0);
	pointer(target, 'pointerdown', 8);
	world.update(0);
	await world.uninstallPlugin(plugin.id);
	expect(controls.contacts.size).toBe(0);
	expect(input.pointer.isDown(0)).toBe(false);
	world.installPlugin(plugin);
	world.update(0);
	const next = inputControls(world.getResource('inputState'));
	pointer(target, 'pointerdown', 8, 5, 5);
	world.update(0);
	expect(next.pointerTransitions.length).toBe(1);
	expect(controls.contacts.size).toBe(0);
	await world.dispose();
	expect(next.contacts.size).toBe(0);
});

for (const phase of ['preUpdate', 'fixedUpdate'] as const) {
	test(`fixed input with ${phase} polling preserves taps, player isolation and catch-up edges`, async () => {
		const target = new EventTarget();
		const world = ECSpresso.create().withFixedTimestep(1 / 8).withPlugin(createInputPlugin({
			target, phase, fixed: true,
			players: {
				one: { jump: { keys: ['j'], codes: ['KeyJ'] } },
				two: { jump: { codes: ['KeyK'] } },
			},
		})).build();
		const first: unknown[] = [];
		const second: unknown[] = [];
		for (const [name, samples] of [['second', second], ['first', first]] as const) {
			world.addSystem(name).inPhase('fixedUpdate').setProcess(({ ecs }) => {
				const controls = inputControls(ecs.getResource('inputState'));
				const step = controls.fixedStep('one');
				samples.push([
					step.step, step.isActive('jump'), step.justActivated('jump'), step.justDeactivated('jump'),
					step.transitions.map(t => t.type), controls.fixedStep('two').justActivated('jump'),
				]);
			});
		}
		await world.initialize();
		key(target, 'keydown', 'j', 'KeyJ');
		key(target, 'keyup', 'j', 'KeyJ');
		world.update(1 / 16);
		expect(first).toHaveLength(0);
		expect(world.getResource('inputState').player('one')?.actions.justActivated('jump')).toBe(false);
		world.update(1 / 16);
		key(target, 'keydown', 'j', 'KeyJ');
		key(target, 'keydown', 'k', 'KeyK');
		world.update(3 / 8);
		expect(first).toEqual([
			[0, false, true, true, ['activated', 'deactivated'], false],
			[1, true, true, false, ['activated'], true],
			[2, true, false, false, [], false],
			[3, true, false, false, [], false],
		]);
		expect(second).toEqual(first);
		await world.dispose();
	});
}

test('freezes retain ordered taps, menu reset discards them, and cancellation retracts an undelivered press', async () => {
	const target = new EventTarget();
	const world = ECSpresso.create().withFixedTimestep(1 / 8).withPlugin(createInputPlugin<'fire', 'input' | 'play'>({
		target, fixed: true, actions: { fire: { keys: ['j'], pointerButtons: [0] } },
		coordinateTransform: (x, y) => ({ x: x / 2, y }),
	})).build();
	const input = world.getResource('inputState');
	const controls = inputControls(input);
	const samples: unknown[] = [];
	world.addSystem('read').inPhase('fixedUpdate').inGroup('play').setProcess(() => {
		const step = controls.fixedStep();
		samples.push([step.step, step.isActive('fire'), step.dropped,
			step.transitions.map(t => 'position' in t ? [t.type, t.pointerId, t.position.x] : t.type)]);
	});
	await world.initialize();
	world.disableSystemGroup('play');
	key(target, 'keydown', 'j');
	world.update(1 / 8);
	expect(input.actions.justActivated('fire')).toBe(true);
	key(target, 'keyup', 'j');
	pointer(target, 'pointerdown', 8, 8);
	pointer(target, 'pointerup', 8, 10);
	pointer(target, 'pointermove', 8, 22);
	world.update(2 / 8);
	expect(samples).toHaveLength(0);
	world.enableSystemGroup('play');
	world.update(1 / 8);
	expect(input.pointer.position.x).toBe(11);
	world.disableSystemGroup('play');
	key(target, 'keydown', 'j');
	key(target, 'keyup', 'j');
	world.update(1 / 8);
	controls.reset();
	world.enableSystemGroup('play');
	world.update(1 / 8);
	pointer(target, 'pointerdown', 9, 4);
	pointer(target, 'pointercancel', 9, 6);
	world.update(1 / 8);
	key(target, 'keydown', 'j');
	input.setActionMap({ fire: { keys: ['k'] } });
	world.update(1 / 8);
	expect(samples).toEqual([
		[3, false, 0, ['activated', 'deactivated', ['down', 8, 4], 'activated', ['up', 8, 5], 'deactivated']],
		[5, false, 0, []],
		[6, false, 0, [['down', 9, 2], ['cancel', 9, 3]]],
		[7, false, 0, []],
	]);
	for (let i = 0; i < 129; i++) {
		key(target, 'keydown', 'k');
		key(target, 'keyup', 'k');
	}
	world.update(1 / 8);
	expect(samples.at(-1)).toEqual([8, false, 2, Array(128).fill(['activated', 'deactivated']).flat()]);
	await world.dispose();
});

test('virtual sources combine with physical input per player, survive partial release and cancel by contact', async () => {
	const target = new EventTarget();
	const plugin = createInputPlugin({
		target, fixed: true,
		players: { p1: { jump: { codes: ['KeyJ'] }, x: {} }, p2: { jump: {}, x: {} } },
	});
	const world = ECSpresso.create().withFixedTimestep(1 / 8).withPlugin(plugin).build();
	const other = ECSpresso.create().withFixedTimestep(1 / 8).withPlugin(plugin).build();
	const input = world.getResource('inputState');
	const controls = inputControls(input);
	const one = controls.virtual('p1');
	const two = controls.virtual('p2');
	const first: unknown[] = [];
	const second: unknown[] = [];
	for (const [label, samples] of [['first', first], ['second', second]] as const) {
		world.addSystem(label).inPhase('fixedUpdate').setProcess(() => {
			const step = controls.fixedStep('p1');
			samples.push([step.isActive('jump'), step.justActivated('jump'), step.justDeactivated('jump')]);
		});
	}
	await world.initialize();
	await other.initialize();
	key(target, 'keydown', 'j', 'KeyJ');
	pointer(target, 'pointerdown', 3);
	one.press(3, 'jump');
	pointer(target, 'pointerdown', 4);
	one.press(4, 'jump');
	one.set('stick', 'x', -0.5);
	one.set('stick2', 'x', 0.5);
	expect(one.value('x')).toBe(-0.5);
	one.set('stick2', 'x', 0.8);
	expect(one.value('x')).toBe(0.8);
	expect(one.value('x', 'stick')).toBe(-0.5);
	for (const invalid of [NaN, Infinity, -1.1, 2]) expect(() => one.set('stick', 'x', invalid)).toThrow(RangeError);
	one.clear('stick2');
	expect(one.value('x')).toBe(-0.5);
	two.press('stick', 'jump');
	world.update(1 / 8);
	expect(input.player('p1')?.actions.justActivated('jump')).toBe(true);
	expect(input.player('p2')?.actions.justActivated('jump')).toBe(true);
	pointer(target, 'pointercancel', 3);
	key(target, 'keyup', 'j', 'KeyJ');
	world.update(1 / 8);
	expect(input.player('p1')?.actions.isActive('jump')).toBe(true);
	other.update(1 / 8);
	expect(other.getResource('inputState').player('p1')?.actions.isActive('jump')).toBe(false);
	pointer(target, 'lostpointercapture', 4);
	world.update(1 / 8);
	expect(input.player('p1')?.actions.justDeactivated('jump')).toBe(true);
	expect(input.player('p2')?.actions.isActive('jump')).toBe(true);

	one.press('tap', 'jump');
	one.release('tap', 'jump');
	world.update(1 / 16);
	expect(input.player('p1')?.actions.justActivated('jump')).toBe(false);
	world.update(3 / 16);
	pointer(target, 'pointerdown', 4);
	one.press(4, 'jump');
	pointer(target, 'lostpointercapture', 4);
	world.update(1 / 8);
	expect(first).toEqual([
		[true, true, false], [true, false, false], [false, false, true],
		[false, true, true], [false, false, false], [false, false, false],
	]);
	expect(second).toEqual(first);
	target.dispatchEvent(new Event('blur'));
	expect(one.value('x')).toBe(0);
	expect(two.value('jump')).toBe(0);
	input.removePlayer('p1');
	input.definePlayer('p1', { jump: {}, x: {} });
	one.press('stale', 'jump');
	world.update(1 / 8);
	expect(input.player('p1')?.actions.isActive('jump')).toBe(false);
	if (false) {
		// @ts-expect-error A virtual action must belong to the configured map.
		one.press('tap', 'other');
		// @ts-expect-error Step readers keep the literal action names.
		controls.fixedStep('p1').isActive('other');
	}
	await world.dispose();
	await other.dispose();
	two.press('stale', 'jump');
	expect(two.value('jump')).toBe(0);
});

test('chorded mouse changes arrive as moves and final up ends numeric virtual holds', async () => {
	const target = new EventTarget();
	const world = ECSpresso.create().withPlugin(createInputPlugin({
		target, actions: { boost: {}, fire: { pointerButtons: [0] }, aim: { pointerButtons: [2] } },
	})).build();
	await world.initialize();
	const input = world.getResource('inputState');
	const controls = inputControls(input);
	const touch = controls.virtual();
	function mouse(type: string, button: number, buttons: number) {
		target.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, pointerType: 'mouse', button, buttons }));
		world.update(0);
	}
	mouse('pointerdown', 0, 1);
	touch.press(1, 'boost');
	mouse('pointermove', 2, 3);
	expect(controls.contacts.get(1)?.buttons).toEqual([0, 2]);
	expect(input.actions.justActivated('aim')).toBe(true);
	mouse('pointermove', 0, 2);
	expect(controls.contacts.get(1)?.buttons).toEqual([2]);
	expect(input.actions.justDeactivated('fire')).toBe(true);
	expect(touch.value('boost')).toBe(1);
	mouse('pointerup', 2, 0);
	expect(controls.contacts.size).toBe(0);
	expect(input.actions.justDeactivated('aim')).toBe(true);
	expect(touch.value('boost')).toBe(0);

	// The final release can be the only event observed outside a target.
	mouse('pointerdown', 0, 1);
	touch.press(1, 'boost');
	mouse('pointerup', 2, 0);
	expect(controls.contacts.size).toBe(0);
	expect(input.pointer.isDown(0)).toBe(false);
	expect(touch.value('boost')).toBe(0);

	// A separate overlay can own the down while only the window sees the up.
	for (const terminal of ['pointerup', 'pointercancel', 'lostpointercapture']) {
		touch.press(1, 'boost');
		mouse(terminal, 0, 0);
		expect(touch.value('boost')).toBe(0);
		expect(controls.pointerTransitions).toEqual([]);
	}
	await world.dispose();
});
