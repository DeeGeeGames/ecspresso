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

## Input delivery

Since 0.27, use `codes: ['KeyW']` for physical locations and `keys` for
logical characters. Get `inputControls(world.getResource('inputState'))`
from the input plugin for independent contacts, pointer transitions and
context reset. Set `capturePointers: true` for controls dragged outside
the target. Positions on transitions are captured at event time.

Enable `fixed: true` for taps that must survive zero or multiple steps.
Read `controls.fixedStep(playerId)` only inside eligible fixed systems.
Omit the player for the unified map. All readers of a step share a view.
Copy records before the next step. Count repeated taps via `transitions`
and check `dropped` if a pause could exceed 256 pending records. Skip
reads during a short gameplay freeze. Reset before changing contexts and
before the first resumed step to avoid replaying menu actions. Keep the
poll active for frame input. Polling cannot recover unsampled gamepad taps.

Use `controls.virtual(playerId)` to press, release, set or clear one
source. Use the pointer ID for automatic contact cleanup or a distinct
string for an adapter. Declare an empty binding for a virtual-only action.
Signed values must be finite in [-1, 1]. Read the strongest contribution
with `value(action)` or inspect a particular source with `value(action, source)`.
The game chooses between digital, virtual and raw gamepad movement.

When available, opt into `gamepad.waitForNeutral` with `buttons: true`
and/or `sticks: true`. After reset, focus loss or reconnection, held
buttons and deflected stick pairs unblock independently. Inspect
`rawAxis()` for physical deflection. Denied default browser polling behaves
like disconnection and retries. The game still assigns controllers.
Use `controls.mouseMovement` once per poll or `fixedStep().mouseMovement`
once per eligible step for relative aim. Lock changes clear pending motion.

Use `rebindAction` on a draft for one context, device list and slot.
Choose reject, swap or share explicitly. Use `restoreActionBindings` per
device against its defaults and allowed controls before `setActionMap`.
Check the [input guide](https://github.com/DeeGeeGames/ecspresso/blob/master/docs/input.md)
for recovery and reserved controls.

## 2D queries and projectiles

Since 0.27, the spatial index rebuilds at 950 in fixed update (local poses)
and 400 in post-update (world poses). Order world-space queries after
transform propagation. `createColliderQuery(world)` from the collision
plugin samples one batch of colliders. Resample after edits. Pass
`{ from, to, shape, layers, exclude }` or omit the shape for a ray.
The first hit has the smallest entry fraction, with entity ID breaking
ties. For ordinary data use `castShape`, `overlapsShape` or `overlapsBeam`.

On versions exposing `strict` on casts, enable it to require interior
overlap for a positive interval. Tangents and endpoint-only touches miss.
`beamEntry` gives the first fraction inside a finite flat-ended beam.
Choose obstacle priority in the application.

For fast shots pass `{ swept: true, range, lifetime }` as the fourth
argument of `createProjectile`. Range is in world units and lifetime in
seconds. Use unparented projectiles and current world transforms for
targets. Sweeps default to the first eligible contact. For piercing or
obstruction rules use the plugin's `onContact` and handle repeated overlaps
in the application. With `publishDamage: false`, route a child hit to the
appropriate owner yourself. Existing three-argument shots use endpoint
collision events and can publish multiple hits before command playback.

## Standalone queries

Confirm exports in the installed package before using these operations.

- The collision3D entry point provides `castShape3D` for bounded rays or
  segments against spheres, boxes, upright capped cylinders and ellipsoids.
  Use `firstHit3D` or `allHits3D` on typed IDs with filters, an explicit
  tie comparator or an exact callback returning a full-segment fraction.
  Set `tieTolerance` to group hits within a normalized fraction of each
  group's earliest hit. It defaults to zero and preserves the raw contacts.
  `sweepShape3D` supports sphere and box pairs only. Its center and contact
  point differ. [3D guide](https://github.com/DeeGeeGames/ecspresso/blob/master/docs/collision-queries3D.md)
- Use `createSpatialIndex` or `createSpatialIndex3D` from the spatial
  entry points for application IDs. Rebuild static cover once and moving
  units after movement. Standalone queries replace the output in input
  order. ECS resource queries append. The corrected 3D snapshot defaults
  are 950 fixed (local) and 400 post-update (propagated). Rebuild after
  subsequent writes before relying on public queries.
  [Spatial guide](https://github.com/DeeGeeGames/ecspresso/blob/master/docs/spatial-index.md)
- For A* retry decisions, use `findPathDetailed` or the pathfinding plugin's
  event `search` statistics. A live frontier at the limit is
  `budgetExhausted`. An exhausted frontier is `unreachable`. A deferred
  request keeps its component and emits nothing yet.

## Frame diagnostics

In 0.27 call `world.enableDiagnostics(true)` before updating or install
the diagnostics plugin. Read `world.diagnosticsFrame` after a successful
update for fixed steps, remaining and discarded seconds, per-label calls
and total milliseconds, query rows, event counts and recorded change marks.
A skipped process has no entry. Keep earlier snapshots for comparison.
Disabling collection clears the current snapshot.
