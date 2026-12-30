import { expect, test } from 'bun:test';
import {
	gamepadAxisOn, gamepadButtonsOn, rebindAction, restoreActionBindings,
	type ActionMap, type BindingEdit, type PhysicalKey,
} from './input';

const pilot = {
	fire: { codes: ['KeyF', 'Space'], gamepadButtons: gamepadButtonsOn(0, 7) },
	handoff: { codes: ['Tab'], gamepadButtons: gamepadButtonsOn(0, 3) },
} satisfies ActionMap;
const command = {
	select: { gamepadButtons: gamepadButtonsOn(0, 0) },
	clear: { gamepadButtons: gamepadButtonsOn(0, 1) },
} satisfies ActionMap;
const buttons = gamepadButtonsOn(0, 0, 1, 3, 7);
const codes: PhysicalKey[] = ['KeyF', 'KeyZ', 'Tab'];

test('reject, swap or share one device binding while preserving other actions, slots and contexts', () => {
	const edit = {
		action: 'fire', device: 'gamepadButtons', allowed: buttons, value: { pad: 0, button: 3 },
	} satisfies BindingEdit<keyof typeof pilot>;
	const rejected = rebindAction(pilot, edit);
	expect(rejected.status).toBe('conflict');
	expect(rejected.conflicts).toEqual([{ action: 'handoff', index: 0 }]);
	expect(rejected.map).toBe(pilot);
	const draft = rebindAction(pilot, { ...edit, onConflict: 'swap' });
	expect(draft.map.fire.gamepadButtons).toEqual(gamepadButtonsOn(0, 3));
	expect(draft.map.handoff.gamepadButtons).toEqual(gamepadButtonsOn(0, 7));
	expect(draft.map.fire.codes).toEqual(['KeyF', 'Space']);
	expect(pilot.fire.gamepadButtons).toEqual(gamepadButtonsOn(0, 7));
	const shared = rebindAction(pilot, { ...edit, onConflict: 'share' });
	expect(shared.map.handoff.gamepadButtons).toEqual(shared.map.fire.gamepadButtons);
	const ambiguous = rebindAction({ ...shared.map, third: { gamepadButtons: gamepadButtonsOn(0, 0) } },
		{ ...edit, action: 'third', onConflict: 'swap' });
	expect(ambiguous.status).toBe('ambiguous');
	expect(ambiguous.conflicts).toHaveLength(2);
	expect(rebindAction(pilot, { action: 'fire', device: 'codes', allowed: codes,
		index: 1, value: 'KeyZ' }).status).toBe('unsupported');
	if (false) {
		// @ts-expect-error Only configured actions are editable.
		rebindAction(pilot, { ...edit, action: 'fly' });
		// @ts-expect-error The chosen binding list determines its control type.
		rebindAction(pilot, { ...edit, value: 'KeyZ' });
		// @ts-expect-error Editing preserves literal action names.
		draft.map.select;
	}
});

test('reject a corrupt saved device as a unit and preserve valid edits in other devices and contexts', () => {
	const saved = {
		fire: { codes: ['KeyZ', 'Tab'], gamepadButtons: gamepadButtonsOn(0, 3) },
		handoff: { codes: ['Tab'], gamepadButtons: gamepadButtonsOn(0, 3) },
		unknown: { codes: ['KeyF'] },
	};
	const keyboard = restoreActionBindings(pilot, { device: 'codes', allowed: codes, saved });
	const restored = restoreActionBindings(keyboard, { device: 'gamepadButtons', allowed: buttons, saved });
	expect(restored.fire.codes).toEqual(['KeyZ', 'Space']);
	expect(Object.keys(restored)).toEqual(['fire', 'handoff']);
	expect(restored.fire.gamepadButtons).toEqual(gamepadButtonsOn(0, 7));
	expect(restored.handoff.gamepadButtons).toEqual(gamepadButtonsOn(0, 3));
	const shared = restoreActionBindings(keyboard, { device: 'gamepadButtons', allowed: buttons, saved, allowShared: true });
	expect(shared.fire.gamepadButtons).toEqual(gamepadButtonsOn(0, 3));
	const other = restoreActionBindings(command, {
		device: 'gamepadButtons', allowed: buttons, saved: { select: command.clear, clear: command.select },
	});
	expect(other.select.gamepadButtons).toEqual(gamepadButtonsOn(0, 1));
	expect(other.clear.gamepadButtons).toEqual(gamepadButtonsOn(0, 0));
	for (const invalid of [null, {}, { fire: saved.fire }, { ...saved, handoff: { codes: ['Escape'] } },
		{ ...saved, handoff: { codes: [] } }, { ...saved, handoff: { codes: [{ code: 'Tab' }] } }]) {
		expect(restoreActionBindings(pilot, { device: 'codes', allowed: codes, saved: invalid })).toEqual(pilot);
	}
	if (false) {
		// @ts-expect-error Restoring keeps the input map's literal action names.
		restored.select;
		// @ts-expect-error Physical codes cannot be restored from a button allowlist.
		restoreActionBindings(pilot, { device: 'codes', allowed: buttons, saved });
	}
});

test('axis direction and slot distinguish controls, but a changed threshold cannot evade a conflict', () => {
	const low = gamepadAxisOn(0, 0, 1, 0.1);
	const high = gamepadAxisOn(0, 0, 1, 0.9);
	const other = gamepadAxisOn(1, 0, 1);
	const reverse = gamepadAxisOn(0, 0, -1);
	const allowed = [low, high, other, reverse];
	const actions = { fire: { gamepadAxes: [low, other] }, move: { gamepadAxes: [reverse] } };
	const result = rebindAction(actions, { action: 'move', device: 'gamepadAxes', allowed, value: high });
	expect(result.conflicts).toEqual([{ action: 'fire', index: 0 }]);
	const invalid = { ...actions, move: { gamepadAxes: [{ ...reverse, threshold: -1 }] } };
	expect(restoreActionBindings(actions, { device: 'gamepadAxes', allowed, saved: invalid })).toEqual(actions);
});
