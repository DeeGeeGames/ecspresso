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
