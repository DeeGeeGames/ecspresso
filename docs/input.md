# Input

Import `createInputPlugin` and `inputControls` from
`ecspresso/plugins/input/input`. Polling defaults to `preUpdate`. It samples
the keyboard, pointers and up to four gamepad slots, then computes unified
and independent player actions. Use `input.actions` for the frame view.

## Keys and context

```ts
const plugin = createInputPlugin({
	actions: { forward: { codes: ['KeyW'], keys: ['ArrowUp'] } },
	players: { p1: { forward: { codes: ['KeyW'] } } },
	preventDefaultCodes: ['KeyW'],
});
```

`keys` and `input.keyboard` use logical `KeyboardEvent.key` values. A
`KeyW` location producing `z` matches both `codes: ['KeyW']` and
`keys: ['z']`. An action matching both activates once. Repeat events
do not retrigger. Keyup releases the original key even if Shift changed.
A missing or unidentified code only supports logical matching, so keep
the same logical value on down and up in synthetic input. A custom
`shouldPreventDefault` takes precedence over every suppression list.

Get the installation's controls with
`const controls = inputControls(world.getResource('inputState'))`.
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
