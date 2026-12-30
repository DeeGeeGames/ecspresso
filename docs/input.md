# Input

Polling defaults to `preUpdate`. It samples
the keyboard, pointers and up to four gamepad slots, then computes unified
and independent player actions. Use `input.actions` for the frame view.

## Keys and context

This example gives the unified map and player one the same initial bindings.
They track their own transitions. The empty `moveX` binding reserves an
action for a virtual axis.

```ts
import ECSpresso from 'ecspresso';
import { createInputPlugin, inputControls, type ActionMap } from 'ecspresso/plugins/input/input';

const actions: ActionMap<'forward' | 'jump' | 'moveX'> = {
	forward: { codes: ['KeyW'], keys: ['ArrowUp'] },
	jump: { codes: ['Space'] },
	moveX: {},
};
const plugin = createInputPlugin({
	actions,
	players: { p1: actions },
	fixed: true,
	preventDefaultCodes: ['KeyW'],
});
const world = ECSpresso.create().withPlugin(plugin).build();
const input = world.getResource('inputState');
const controls = inputControls(input);
```

`keys` and `input.keyboard` use logical `KeyboardEvent.key` values. A
`KeyW` location producing `z` matches both `codes: ['KeyW']` and
`keys: ['z']`. An action matching both activates once. Repeat events
do not retrigger. Keyup releases the original key even if Shift changed.
A missing or unidentified code only supports logical matching, so keep
the same logical value on down and up in synthetic input. A custom
`shouldPreventDefault` takes precedence over every suppression list.

Call `controls.reset()` when changing contexts. Blur, hidden documents
and detach also reset the installation. This clears raw and sampled
state, including edges, without generating releases. Maps survive.
By default the next poll samples gamepads again, so held buttons can
activate immediately. Enable the neutral policy below to prevent this.

## Gamepad focus and handoff

The default poller treats an unavailable Gamepad API or a browser
`SecurityError` as disconnected slots and retries at the next poll.
A previously held button releases once and analog readings clear. Other
input sources and systems keep running. Errors from a custom
`gamepad.poll` propagate to the caller.

```ts
const gamepad = {
	deadzone: 0.15,
	waitForNeutral: { buttons: true, buttonThreshold: 0.05, sticks: true },
};
const plugin = createInputPlugin({ gamepad, actions, fixed: true });
```

Enable either or both options. Polling pauses for all pads while the
target or window is blurred or the document is hidden. Slots appear
disconnected, including when the plugin starts in a visible but unfocused
frame. The first sample after focus returns, after
`controls.reset()`, or on reconnection checks each enabled control
independently. A different ID in an occupied slot also triggers the check.
An initial connection in a focused document accepts the first press.

- Each held button, including an analog trigger, waits for `pressed` to
  be false and its value to be at most `buttonThreshold` (default 0.05,
  range 0 to 1). Its button state and `buttonValue()` read as released
  while blocked.
- Each standard stick (axes 0/1 and 2/3) waits until the pair returns
  within the radial deadzone. A centered right stick is usable even
  while the left is blocked. `axis()` returns zero for a blocked pair,
  and `rawAxis()` exposes its actual deflection. Unpaired axes and those
  beyond the two standard sticks pass through from the current sample.
  Action thresholds still apply to the adjusted values after release.

Blocked controls contribute no frame or fixed actions. Releasing one
arms that control, so its next press arrives once. Other pads, keyboard
and virtual sources can still drive the same action. For a menu handoff,
change the map and call `controls.reset()` before resuming gameplay.
The reset affects every map. The application decides who owns each slot
and when to permit reassignment.

## Editing and restoring bindings

Use a separate action map per context. Each helper works on one list
(`keys`, `codes`, `pointerButtons`, `gamepadButtons` or `gamepadAxes`)
and leaves the input map unchanged. Neither helper needs a world.

```ts
import ECSpresso from 'ecspresso';
import {
	createInputPlugin, rebindAction, restoreActionBindings, gamepadButtonsOn, type ActionMap,
} from 'ecspresso/plugins/input/input';

const defaults = {
	fire: { codes: ['KeyF'], gamepadButtons: gamepadButtonsOn(0, 7) },
	handoff: { codes: ['Tab'], gamepadButtons: gamepadButtonsOn(0, 3) },
} satisfies ActionMap;
const buttons = gamepadButtonsOn(0, 3, 7);
function restorePilot(saved: unknown) {
	const keyboard = restoreActionBindings(defaults, {
		device: 'codes', allowed: ['KeyF', 'KeyZ', 'Tab'], saved,
	});
	return restoreActionBindings(keyboard, {
		device: 'gamepadButtons', allowed: buttons, saved,
	});
}
const world = ECSpresso.create().withPlugin(createInputPlugin({
	actions: defaults, players: { p1: defaults },
})).build();
const input = world.getResource('inputState');
const savedPilot: unknown = JSON.parse('{"fire":{"codes":["KeyZ"]},"handoff":{"codes":["Tab"]}}');
const draft = rebindAction(restorePilot(savedPilot), {
	action: 'fire', device: 'gamepadButtons', allowed: buttons,
	value: { pad: 0, button: 3 }, onConflict: 'swap',
});
if (draft.status === 'applied') {
	input.setActionMap(draft.map);
	input.player('p1')?.setActionMap(draft.map);
}
```

Apply the draft only on confirmation. The caller owns
the save format, version checks and conversion of device preferences to
current slot numbers.

An edit replaces one slot (`index` defaults to 0). Missing slots, reserved
controls outside `allowed`, and unsupported replacements return
`unsupported`. A no-op returns `unchanged`. The result lists conflicting
action names and indices. The default policy returns `conflict` and keeps
the map. Use `share` for intentional duplicates or `swap` for a unique pair.
A swap with multiple owners on either side returns `ambiguous`. Pad
indices distinguish controllers. The same half-axis conflicts even
with a different threshold.

Restoration reads an unknown saved action map, using the supplied defaults
to determine editable slots. Each editable list must have the original
length and contain allowed values at those slots. Duplicate assignments
require `allowShared: true`. Missing or invalid data in an editable slot
keeps the supplied map for that entire device list. Unknown actions are
ignored and reserved slots keep their defaults. This preserves a valid
keyboard edit if the controller map is corrupt. Restore each context
independently.

## Pointers

`input.pointer.position` follows the most recent down, move or up across
pointers. Its button queries combine all contacts. The first press and
final release of each button set the corresponding edge. A single pointer
therefore works as before, including `pointer.delta` between polls.

For two simultaneous controls, iterate `controls.contacts` by pointer ID.
Each active entry has its own `pointerType`, `position` and `buttons`.
Read `controls.pointerTransitions` for individual `down`, `up` and `cancel`
records, including taps entirely between polls. Positions are transformed
at event time, so later motion cannot replace the release point. A capture
loss uses the last known position. These collections refresh in place each
poll. The newest 256 button changes are retained between polls.

Set `capturePointers: true` to request capture on the pressed element.
Plain event targets also work. With an element target the plugin listens
on the window for contacts ending outside. Cancellation or capture loss
ends only that ID. Subsequent up or lost-capture events are ignored once
the contact has ended. Reset releases outstanding captures.

### Relative mouse movement

Use the inferred results of `inputControls(input)` and `controls.fixedStep()`
or annotate them as `SampledInputControls<A>` and `SampledFixedInput<A>`.
The structural interfaces `InputControls<A>` and `FixedInput<A>` still
allow providers without mouse data.

`controls.mouseMovement` sums finite `movementX` and `movementY` from mouse
`pointermove` events between polls. Missing or non-finite components
contribute zero. Touch, pen and compatibility `mousemove` events do not
contribute. The values use browser units, independent of
`coordinateTransform` and the absolute `pointer.delta`. Under pointer
lock, moves of +11 and −3 can give a relative x of 8 with no change
in position. The sample remains stable for all readers until the next
poll, then reads zero when idle.

Use the frame sample once each frame or, with `fixed: true`, read the
buffered version in the simulation.

```ts
world.addSystem('aim').inPhase('fixedUpdate').setProcess(() => {
	const { x, y } = controls.fixedStep().mouseMovement;
	camera.yaw += x * sensitivity;
	camera.pitch -= y * sensitivity;
});
```

Each map accumulates movement across frames with no fixed reads. The
first eligible step receives the full displacement, all readers in that
step see the same values, and subsequent catch-up steps see zero until
more motion arrives. A lock change clears pending and sampled movement
without discarding action edges. Reset, blur, a hidden document and
detach also clear motion. The application owns pointer lock, sensitivity,
axis inversion and the camera.

## Fixed-step input

Enable `fixed: true` when installing the plugin. Pull a view in
`fixedUpdate`, after the input poll. With the default `preUpdate` poll, phase
order already provides this. If the plugin itself runs in `fixedUpdate`,
order the reader `.after(inputSystems.update)`.

```ts
world.addSystem('jump').inPhase('fixedUpdate').setProcess(() => {
	if (hitStop) return;
	const step = controls.fixedStep('p1');
	if (step.justActivated('jump')) jump();
});
```

Here `hitStop` and `jump()` belong to the game. Register systems before
calling `await world.initialize()`, then advance the world with `world.update(dt)`.

Omit the ID for unified actions. Each player and the unified map have
independent buffers. The first read for a given `world.completedFixedSteps`
index makes that step eligible. Every reader gets the same view until the
next eligible step. The view is reused, so copy records for longer storage.
Call only in fixed systems. Reading during a frame callback can claim the
next index early. A disabled gameplay group or a hit stop can skip reads
while the world keeps running. Leave the input plugin enabled to keep
sampling pads and frame actions. Call `reset()` on both sides of a menu
transition to discard gameplay input collected before and during the menu.

Frame actions still compare consecutive polls. A complete tap between
polls leaves no held frame action. Fixed input captures the observed
activation and deactivation, even with zero simulation steps in the
frame. `step.isActive` reflects held state. Both edge predicates can be
true in one step. Iterate `step.transitions` to count separate taps in
order. Every player can see the original pointer records before their
resulting action edges. Pointer ownership and projection belong to the
game. An action stays active until all its sources release. A cancelled
last contact retracts its pending activation, or deactivates an already
delivered hold. A change of action map clears that map's buffer and
samples held sources without generating an activation. Make such changes
between steps. The newest 256 records per map survive overflow.
`step.dropped` counts discarded records since the prior eligible step.

A gamepad poll cannot detect a press and release entirely between samples.
For a scripted example, run `bun examples/player-input/pad-handoff.ts`.
Two injected pads demonstrate validated button preference loading, disconnect,
slot reuse, deliberate reassignment preserving the first press, and a
menu reset that holds back a pressed confirm button until release. The
application also requires the left stick to settle before enabling all play.
Persist a validated action preference separately from transient browser
slots. A pad ID does not uniquely identify a controller.

## Virtual sources

```ts
const touch = controls.virtual('p1'); // omit the player ID for unified actions
touch.press(pointerId, 'jump');
touch.set('tilt', 'moveX', -0.7);
touch.release(pointerId, 'jump');
touch.clear('tilt');
```

Use a distinct string per adapter or a pointer ID per contact. A normal
pointer up releases the matching numeric source automatically. Cancellation
and lost capture cancel it. Use `release` or `set(..., 0)` for a tap that
must reach the next eligible step. `clear` cancels all holds from just that
source on that map. Reset clears all sources. A removed player's handles
cannot affect a replacement player. No virtual input mutates raw devices.

Declare a virtual-only action with an empty binding, such as `moveX: {}`.
The same inferred action names apply to virtual, frame and fixed APIs.
Any nonzero contribution or active physical binding holds the action.
Virtual input affects ordinary frame actions on the next poll. Fixed
input records transitions immediately. Read a source's current signed
value with `touch.value('moveX', 'tilt')`. Without a source, the largest
absolute virtual contribution wins, with the earliest still-active source
winning ties. Values must be finite in [-1, 1]. Invalid values throw
`RangeError` and preserve the last valid value.

In the [player input demo](https://ecspresso.deegeegames.com/examples/player-input/),
drag the stick with one finger and hold **Boost** with another. Release
Boost while dragging to slow down without stopping. Each control uses its
own pointer ID. The [example code](https://github.com/DeeGeeGames/ecspresso/blob/master/examples/player-input/player-input.ts)
chooses each movement axis independently, taking the first nonzero value
from the keyboard, the virtual stick, then the first gamepad.
