import ECSpresso from 'ecspresso';
import {
	createInputPlugin, gamepadButtonsOn, inputControls, rebindAction,
	type GamepadLike, type PlayerInput,
} from 'ecspresso/plugins/input/input';

// This example supports just two face buttons. Save the preference separately
// from transient browser slot assignments and validate before changing the map.
function restore(player: PlayerInput<'jump'>, slot: number, encoded: string) {
	let value: unknown;
	try {
		value = JSON.parse(encoded);
	} catch {
		return false;
	}
	if (!value || typeof value !== 'object' || !('v' in value) || value.v !== 1
		|| !('jump' in value) || typeof value.jump !== 'number') return false;
	const edit = rebindAction(player.getActionMap(), {
		action: 'jump', device: 'gamepadButtons', allowed: gamepadButtonsOn(slot, 0, 1),
		value: { pad: slot, button: value.jump },
	});
	if (edit.status === 'unsupported') return false;
	player.setActionMap(edit.map);
	return true;
}

function pad(id: string, x = 0, pressed = -1): GamepadLike {
	return {
		id, connected: true, axes: [x, 0],
		buttons: [0, 1].map(i => ({ pressed: pressed === i, value: Number(pressed === i) })),
	};
}

/** A deterministic application policy demo using two injected pad slots. */
export async function runPadHandoff() {
	// The plugin suspends even injected pad polls while the page is inactive.
	if (typeof document !== 'undefined' && (document.hidden || !document.hasFocus())) {
		await new Promise<void>(resolve => {
			function startWhenFocused() {
				if (document.hidden || !document.hasFocus()) return;
				document.removeEventListener('visibilitychange', startWhenFocused);
				window.removeEventListener('focus', startWhenFocused);
				resolve();
			}
			document.addEventListener('visibilitychange', startWhenFocused);
			window.addEventListener('focus', startWhenFocused);
		});
	}
	const slots: (GamepadLike | null)[] = [pad('A'), pad('B')];
	const world = ECSpresso.create().withFixedTimestep(1 / 8).withPlugin(createInputPlugin({
		target: new EventTarget(), fixed: true,
		gamepad: { poll: () => slots, waitForNeutral: { buttons: true, sticks: true } },
		players: {
			left: { jump: { gamepadButtons: gamepadButtonsOn(0, 0) } },
			right: { jump: { gamepadButtons: gamepadButtonsOn(1, 0) } },
		},
	})).build();
	const input = world.getResource('inputState');
	const controls = inputControls(input);
	let owner: 0 | 1 | undefined = 0;
	let menuReady = true;
	let playReady = true;
	let jumps = 0;
	const log: string[] = [];

	// Always advance both candidates. While waiting for neutral, ignore
	// their edges so old presses cannot be replayed after reassignment.
	world.addSystem('route-pad').inPhase('fixedUpdate').setProcess(() => {
		const left = controls.fixedStep('left');
		const right = controls.fixedStep('right');
		if (owner === undefined) return;
		const current = input.gamepads[owner];
		if (!current?.connected) {
			owner = undefined;
			menuReady = playReady = false;
			return;
		}
		if (!current.isDown(0) && !current.isDown(1)) menuReady = true;
		// Our game requires this stick to settle before enabling *all* play.
		// axis(0) is already gated, so inspect the actual deflection here.
		if (menuReady && Math.abs(current.rawAxis(0)) <= 0.15) playReady = true;
		const selected = owner === 0 ? left : right;
		if (playReady && selected.justActivated('jump')) jumps++;
	});

	function check(condition: boolean, message: string) {
		if (!condition) throw new Error(message);
		log.push(message);
	}

	try {
		await world.initialize();
		const left = input.player('left');
		if (!left) throw new Error('Missing left slot');
		const saved = JSON.stringify({ v: 1, jump: 1 });
		check(restore(left, 0, saved) && !restore(left, 0, '{"v":1,"jump":8}')
			&& !restore(left, 0, '{') && left.getActionMap().jump.gamepadButtons?.[0]?.button === 1,
		'Valid mapping restored, invalid changes rejected');
		world.update(1 / 8);
		slots[0] = pad('A', 0, 1);
		world.update(1 / 8);
		check(jumps === 1, 'Pad A jumped with the saved button');

		slots[0] = null;
		world.update(1 / 8);
		check(owner === undefined && input.gamepads[0]?.justReleased(1) === true, 'Disconnect cleared the claim');
		slots[0] = pad('C', 1);
		world.update(1 / 8);
		check(owner === undefined && input.gamepads[0]?.id === 'C', 'Slot reuse did not claim the new pad');

		// A deliberate reconnect claim can accept menu buttons while a
		// non-neutral stick still blocks gameplay.
		owner = 0;
		world.update(1 / 8);
		check(menuReady && !playReady, 'Menu ready, gameplay waiting for a neutral stick');
		slots[0] = pad('C');
		world.update(1 / 8);
		check(playReady, 'Neutral stick enabled gameplay');

		// On an ordinary handoff, route the first press immediately.
		owner = 1;
		slots[1] = pad('B', 0, 0);
		world.update(1 / 8);
		check(jumps === 2, 'Pad B kept its first press after reassignment');

		// Leave a menu while its confirm button is still held. The gate
		// suppresses that button across both catch-up steps.
		controls.reset();
		world.update(2 / 8);
		check(jumps === 2 && !input.gamepads[1]?.isDown(0), 'Held confirm did not jump on resume');
		slots[1] = pad('B');
		world.update(0);
		slots[1] = pad('B', 0, 0);
		world.update(2 / 8);
		check(jumps === 3, 'The next deliberate press jumped once');
		return log;
	} finally {
		await world.dispose();
	}
}

if (import.meta.main) console.log((await runPadHandoff()).join('\n'));
