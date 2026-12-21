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
