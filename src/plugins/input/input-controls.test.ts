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
