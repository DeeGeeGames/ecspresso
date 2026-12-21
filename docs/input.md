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
Gamepads are sampled again at the next poll. If a menu requires neutral
sticks or buttons before entry, gate that in the application.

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
slot reuse, a reconnect that waits for neutral gameplay input, and deliberate
reassignment preserving the first press. The example makes these choices
in application code. Persist a validated action preference, not a transient
browser slot or a claim that a pad ID uniquely identifies a controller.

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
