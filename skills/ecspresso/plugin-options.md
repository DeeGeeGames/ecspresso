# Selected plugin options

## Timer slots

An entity can carry independent named timers. Compose feature slot unions with
`createTimerPlugin<FighterSlots | CarrierSlots>()` to narrow the slot map to
`Partial<Record<Slots, Timer>>` and catch misspelled keys. Omitting the generic
accepts arbitrary strings. React to `slot.justFinished` or `onComplete`.
The caller owns despawn.

## Camera controls

For Three.js orbit, follow and shake, narrow the camera state by `projection`.
Perspective uses `fov` and `setFov`. Orthographic uses `zoom` and `setZoom`,
with `minZoom` and `maxZoom` clamping both wheel input and explicit zoom.
Choose `wheelMode` from `auto`, `distance`, `zoom` and `disabled`.

## Sprite animation

- For existing texture arrays use `defineSpriteAnimation` or `defineSpriteAnimations`.
- For PixiJS atlases load with `spritesheetLoader<S>(url)`. It checks the atlas
  shape. Use `clipFromSheet(sheet, name, options?)` or
  `animationSetFromSheet(id, sheet, options?)`. Both reject empty animations.
- For literal animation names, pass a concrete type such as
  `interface MyData extends SpritesheetData { animations: { idle: string[]; walk: string[] } }`
  to the loader. Intersecting with `SpritesheetData` retains its string index
  signature and widens the keys.
- Without atlas JSON, await `clipFromGrid({ source, frameWidth, frameHeight, columns, rows })`.
  PixiJS loads lazily. Supply exactly one of `rows`, `count` or `indices`.
  Check grid bounds, spacing and margin when frames appear offset.

## HUD components

Provide renderer2D `bounds` and input plugin `inputState`. Configure a layer
with `screenSpaceLayers: ['ui']`. Anchor `uiElement` and add `uiLabel`, `uiPanel`
or `uiProgressBar`. Buttons use `uiButton`, `uiInteractive`, `uiInteraction`
and `uiDisabled` with AABB hit testing and `uiButtonPressed` / `uiButtonHovered`.
For a rolling `uiMessageLog`, call `appendLogLine(ecs, entityId, line)` with
a `LogFragment[]` line to publish `uiLogAppended`.
