import { expect, test } from 'bun:test';
import ECSpresso from '../../ecspresso';
import {
	createInputPlugin, gamepadAxisOn, gamepadButtonsOn, inputControls,
	type ActionMap, type FixedInput, type GamepadLike, type InputControls,
} from './input';

function pad(pressed = false, left = 0, right = 0, trigger = 0, id = 'pad'): GamepadLike {
	return {
		id, connected: true, axes: [left, 0, right, 0],
		buttons: [{ pressed, value: Number(pressed) }, { pressed: trigger > 0.5, value: trigger }],
	};
}

test('browser denial disconnects a held pad once without blocking other sources or subsequent polls', async () => {
	const target = new EventTarget();
	const actions = {
		fire: { gamepadButtons: gamepadButtonsOn(0, 0) },
		move: { gamepadAxes: [gamepadAxisOn(0, 0, 1)] },
		jump: { codes: ['Space'] }, aim: { pointerButtons: [0] }, boost: {},
	} satisfies ActionMap;
	const world = ECSpresso.create().withFixedTimestep(1 / 8).withPlugin(createInputPlugin({
		target, fixed: true, actions, players: { one: actions },
	})).build();
	const input = world.getResource('inputState');
	const controls = inputControls(input);
	const releases: boolean[][] = [];
	world.addSystem('play').inPhase('fixedUpdate').setProcess(() => {
		const step = controls.fixedStep();
		const player = controls.fixedStep('one');
		releases.push([step.justDeactivated('fire'), player.justDeactivated('move')]);
	});

	let denied = false;
	const original = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
	Object.defineProperty(navigator, 'getGamepads', { configurable: true, value() {
		if (denied) throw new DOMException('Denied', 'SecurityError');
		return [pad(true, 1)];
	} });
	try {
		await world.initialize();
		world.update(1 / 8);
		expect(input.gamepads[0]?.isDown(0)).toBe(true);
		denied = true;
		target.dispatchEvent(Object.assign(new Event('keydown'), { code: 'Space', key: ' ' }));
		target.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, pointerId: 4 }));
		controls.virtual().press('touch', 'boost');
		world.update(1 / 8);
		expect(input.actions.justActivated('jump')).toBe(true);
		expect(input.actions.justActivated('aim')).toBe(true);
		expect(input.actions.justActivated('boost')).toBe(true);
		expect(input.gamepads[0]?.justReleased(0)).toBe(true);
		expect(input.gamepads[0]?.axis(0)).toBe(0);
		expect(input.gamepads[0]?.rawAxis(0)).toBe(0);
		expect(input.gamepads[0]?.buttonValue(0)).toBe(0);
		expect(input.player('one')?.actions.justDeactivated('fire')).toBe(true);
		world.update(1 / 8);
		expect(input.gamepads[0]?.justReleased(0)).toBe(false);
		expect(input.actions.justDeactivated('move')).toBe(false);
		expect(releases).toEqual([[false, false], [true, true], [false, false]]);
		denied = false;
		world.update(1 / 8);
		expect(input.actions.justActivated('fire')).toBe(true);
	} finally {
		if (original) Object.defineProperty(navigator, 'getGamepads', original);
		else Reflect.deleteProperty(navigator, 'getGamepads');
		await world.dispose();
	}
});

test('a custom poller retains its own error policy', async () => {
	const error = new DOMException('Custom failure', 'SecurityError');
	const world = ECSpresso.create().withPlugin(createInputPlugin({
		target: new EventTarget(),
		gamepad: { poll() { throw error; } },
	})).build();
	await world.initialize();
	try {
		expect(() => world.update(0)).toThrow(error);
	} finally {
		await world.dispose();
	}
});

test('installing in an unfocused visible document arms the gate before the first pad sample', async () => {
	const target = new EventTarget();
	const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
	const page = Object.assign(new EventTarget(), { hidden: false, hasFocus: () => false });
	let held = true;
	const world = ECSpresso.create().withPlugin(createInputPlugin({
		target,
		gamepad: {
			poll: () => [pad(held, Number(held))],
			waitForNeutral: { buttons: true, sticks: true },
		},
		actions: { fire: { gamepadButtons: gamepadButtonsOn(0, 0) } },
	})).build();
	const input = world.getResource('inputState');
	Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
	try {
		await world.initialize();
		world.update(0);
		expect(input.gamepads[0]?.connected).toBe(false);
		const focusWindow = typeof window === 'undefined' ? target : window;
		focusWindow.dispatchEvent(new Event('focus'));
		world.update(0);
		expect(input.gamepads[0]?.connected).toBe(true);
		expect(input.gamepads[0]?.axis(0)).toBe(0);
		expect(input.actions.isActive('fire')).toBe(false);
		held = false;
		world.update(0);
		held = true;
		world.update(0);
		expect(input.actions.justActivated('fire')).toBe(true);
		expect(input.gamepads[0]?.axis(0)).toBe(1);
	} finally {
		await world.dispose();
		if (original) Object.defineProperty(globalThis, 'document', original);
		else Reflect.deleteProperty(globalThis, 'document');
	}
});

test('focus and reset gate each held button, analog trigger and stick without consuming a deliberate edge', async () => {
	const target = new EventTarget();
	const slots: (GamepadLike | null)[] = [pad(true, 1, 0, 0.15), pad()];
	const actions = {
		fire: { gamepadButtons: gamepadButtonsOn(0, 0) },
		thrust: { gamepadButtons: gamepadButtonsOn(0, 1) },
		move: { gamepadAxes: [gamepadAxisOn(0, 0, 1)] },
		aim: { gamepadAxes: [gamepadAxisOn(0, 2, 1)] },
	};
	const world = ECSpresso.create().withFixedTimestep(1 / 8).withPlugin(createInputPlugin({
		target, fixed: true, actions, players: {
			one: actions,
			two: { ...actions, fire: { gamepadButtons: gamepadButtonsOn(1, 0) } },
		},
		gamepad: { poll: () => slots, waitForNeutral: { buttons: true, sticks: true, buttonThreshold: 0.1 } },
	})).build();
	const input = world.getResource('inputState');
	const controls = inputControls(input);
	const presses: boolean[][] = [];
	world.addSystem('play').inPhase('fixedUpdate').setProcess(() => {
		presses.push([controls.fixedStep().justActivated('fire'),
			controls.fixedStep('one').justActivated('fire'), controls.fixedStep('two').justActivated('fire')]);
	});
	await world.initialize();
	world.update(1 / 8);
	expect(input.actions.justActivated('fire')).toBe(true);
	target.dispatchEvent(new Event('blur'));
	slots[0] = pad();
	world.update(1 / 8);
	expect(input.gamepads[0]?.connected).toBe(false);
	target.dispatchEvent(new Event('focus'));
	slots[0] = pad(true, 1, 0, 0.15);
	world.update(0);
	expect(input.actions.justActivated('fire')).toBe(false);
	expect(input.gamepads[0]?.isDown(0)).toBe(false);
	expect(input.gamepads[0]?.buttonValue(1)).toBe(0);
	expect(input.gamepads[0]?.axis(0)).toBe(0);
	expect(input.gamepads[0]?.rawAxis(0)).toBe(1);
	slots[0] = pad(true, 1, 1, 1);
	slots[1] = pad(true);
	world.update(2 / 8);
	expect(input.actions.isActive('move')).toBe(false);
	expect(input.actions.isActive('thrust')).toBe(false);
	expect(input.actions.justActivated('aim')).toBe(true);
	expect(input.player('two')?.actions.justActivated('fire')).toBe(true);
	slots[0] = pad(false, 0.1, 0, 0.1);
	world.update(0);
	slots[0] = pad(true, 1, 1, 1);
	world.update(0);
	expect(input.actions.justActivated('fire')).toBe(true);
	expect(input.actions.justActivated('thrust')).toBe(true);
	expect(input.actions.justActivated('move')).toBe(true);
	world.update(2 / 8);
	expect(presses).toEqual([
		[true, true, false], [false, false, false], [false, false, true],
		[false, false, false], [true, true, false], [false, false, false],
	]);

	controls.reset();
	world.update(1 / 8);
	expect(input.actions.isActive('fire')).toBe(false);
	controls.virtual('one').press('touch', 'fire');
	world.update(1 / 8);
	expect(presses.at(-1)).toEqual([false, true, false]);
	slots[0] = null;
	world.update(1 / 8);
	slots[0] = pad(true, 1, 0, 0, 'replacement');
	world.update(1 / 8);
	expect(input.gamepads[0]?.id).toBe('replacement');
	expect(input.gamepads[0]?.isDown(0)).toBe(false);
	expect(input.actions.isActive('move')).toBe(false);
	expect(input.player('one')?.actions.isActive('fire')).toBe(true);
	await world.dispose();
});

test('default resampling and independent button and stick policies survive reset', async () => {
	for (const policy of [undefined, { sticks: true }, { buttons: true }] as const) {
		const world = ECSpresso.create().withPlugin(createInputPlugin({
			target: new EventTarget(),
			gamepad: { poll: () => [pad(true, 1)], waitForNeutral: policy, deadzone: 0 },
		})).build();
		await world.initialize();
		const input = world.getResource('inputState');
		inputControls(input).reset();
		world.update(0);
		expect(input.gamepads[0]?.justPressed(0)).toBe(!(policy && 'buttons' in policy));
		expect(input.gamepads[0]?.axis(0)).toBe(policy && 'sticks' in policy ? 0 : 1);
		await world.dispose();
	}
});

test('a replacement pad with an unpaired axis cannot inherit the old stick value', async () => {
	let slot = pad(false, 0, 1);
	const world = ECSpresso.create().withPlugin(createInputPlugin({
		target: new EventTarget(),
		gamepad: { poll: () => [slot], waitForNeutral: { sticks: true } },
		actions: { aim: { gamepadAxes: [gamepadAxisOn(0, 2, 1)] } },
	})).build();
	await world.initialize();
	const input = world.getResource('inputState');
	world.update(0);
	expect(input.actions.isActive('aim')).toBe(true);
	slot = { ...slot, id: 'replacement', axes: [0, 0, 0] };
	world.update(0);
	expect(input.gamepads[0]?.rawAxis(2)).toBe(0);
	expect(input.gamepads[0]?.axis(2)).toBe(0);
	expect(input.actions.justDeactivated('aim')).toBe(true);
	slot = { ...slot, axes: [0, 0, 0.75] };
	world.update(0);
	expect(input.gamepads[0]?.axis(2)).toBe(0.75);
	expect(input.actions.justActivated('aim')).toBe(true);
	await world.dispose();
});

test('relative mouse samples survive zero-step frames and reach each fixed reader only once during catch-up', async () => {
	const target = new EventTarget();
	const world = ECSpresso.create().withFixedTimestep(1 / 8).withPlugin(createInputPlugin({
		target, fixed: true, players: { one: { aim: {} } },
		coordinateTransform: (x, y) => ({ x: x / 2, y: y * 2 }),
	})).build();
	const input = world.getResource('inputState');
	const controls = inputControls(input);
	const samples: number[][] = [];
	world.addSystem('camera').inPhase('fixedUpdate').setProcess(() => {
		const { x, y } = controls.fixedStep().mouseMovement;
		samples.push([x, y, controls.fixedStep().mouseMovement.x, controls.fixedStep('one').mouseMovement.y]);
	});
	await world.initialize();
	function move(movementX: number, movementY: number, pointerType = 'mouse', type = 'pointermove') {
		target.dispatchEvent(Object.assign(new Event(type), {
			pointerType, movementX, movementY, clientX: 120, clientY: 120,
		}));
	}
	move(0, 0);
	world.update(0);
	move(11, 4);
	move(-3, -4);
	move(11, 4, 'mouse', 'mousemove');
	move(20, 8, 'touch');
	move(20, 8, 'pen');
	world.update(1 / 16);
	expect(input.pointer.position).toEqual({ x: 60, y: 240 });
	expect(input.pointer.delta).toEqual({ x: 0, y: 0 });
	expect(controls.mouseMovement).toEqual({ x: 8, y: 0 });
	move(NaN, 5);
	expect(controls.mouseMovement.x).toBe(8);
	world.update(0);
	expect(controls.mouseMovement).toEqual({ x: 0, y: 5 });
	world.update(3 / 16);
	expect(controls.mouseMovement).toEqual({ x: 0, y: 0 });
	expect(samples).toEqual([[8, 5, 8, 5], [0, 0, 0, 0]]);
	move(1, Infinity);
	world.update(0);
	move(3, 3);
	target.dispatchEvent(new Event('blur'));
	world.update(1 / 8);
	expect(samples.at(-1)).toEqual([0, 0, 0, 0]);
	move(3, 3);
	controls.reset();
	world.update(0);
	expect(controls.mouseMovement.x).toBe(0);
	move(3, 3);
	world.update(0);
	await world.dispose();
	expect(controls.mouseMovement.x).toBe(0);
	if (false) {
		// Existing structural providers need no mouse data.
		const fixed: FixedInput<'aim'> = { ...input.actions, step: 0, transitions: [], dropped: 0 };
		const provider: InputControls<'aim'> = {
			fixedStep: () => fixed, virtual: controls.virtual, reset: controls.reset,
			contacts: new Map(), pointerTransitions: [],
		};
		provider.fixedStep().isActive('aim');
		// @ts-expect-error Individual readers must not mutate the shared step.
		controls.fixedStep().mouseMovement.y = 0;
	}
});
