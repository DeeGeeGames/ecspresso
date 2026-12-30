# Contextual mechanic recipes

Read only the section selected by the current task. These are diagnosis lessons,
not requirements to redesign every mechanic. Follow the linked contracts for the
installed version.

## Writers feeding changed consumers

- **Applies:** a writer feeds a transform, UI, or other `changed` consumer.
- **Failure:** values change in memory, but the consumer skips the update; spawn
  marks make the first frame appear correct and hide a missing later mark.
- **Inspect:** all writers, including event handlers and helpers; consumer
  subscription and scheduling; automatic marks and manual publication.
- **Remedy:** use the supported [change-tracking contract](change-tracking.md)
  at the actual owner. Declare query writes or publish manual marks as
  appropriate; do not widen declarations just to silence type errors.
- **Verify:** consume the spawn baseline, perform a later write through the real
  producer, and assert the downstream result at its intended run. Include a
  no-change case if per-entity marking precision matters.
- **Excludes:** consumers that intentionally poll values, and unrelated writers.
  Do not add change tracking everywhere or treat `mutates` as a complete graph.

## Presentation ownership

- **Applies:** a visible effect shares properties with a renderer synchronization
  system, animation, tween, or view cache.
- **Failure:** setting tint/alpha/scale appears locally correct but synchronization
  restores the base value before display, or the next frame erases feedback.
- **Inspect:** every writer of the affected presentation property; source
  components, renderer order, cached view objects, and cleanup ownership.
- **Remedy:** choose a single final writer or deliberate composition rule at the
  existing adapter. Store effect state where that writer reads it; coordinate
  ordering only when it explains the ownership. Use [plugins.md](plugins.md)
  for the actual adapter and [lifecycle.md](lifecycle.md) for lifetime rules.
- **Verify:** observe the real adapter after synchronization across multiple
  frames, including effect expiry and entity/screen removal. Simulation of the
  effect state alone does not establish visibility.
- **Excludes:** pure state/calculation changes and adapters with no competing
  writer. Do not add a second renderer or a universal visual-style rule.

## Pause consistency

- **Applies:** pause/overlay behavior should freeze some simulation or effects.
- **Failure:** movement stops but damage, timers, tweens, coroutines, or transient
  expiry continue; resume reveals a state that advanced behind the menu.
- **Inspect:** independently advancing plugins and clocks, live event gates,
  screen scopes, system groups, and resume/exit hooks. Determine which menu/UI
  behavior should intentionally continue; ask when this changes product policy.
- **Remedy:** apply the existing [pause/lifecycle mechanisms](lifecycle.md#pause-and-overlays)
  to the owners that must freeze, including event paths where relevant. Keep
  intended navigation and UI activity running; a screen overlay is not a global
  pause promise.
- **Verify:** advance known time while paused and after resume. Assert frozen
  simulation state and deliberately active UI/clock state separately, then
  observe the overlay interaction when presentation is part of the request.
- **Excludes:** unrelated background activity and requests that do not change
  pause. Do not invent global pause scopes or a new clock API.

## Transient responses

- **Applies:** hit flashes, knockback, invulnerability, temporary animations, or
  similar bounded responses are requested.
- **Failure:** feedback never expires, repeat hits stack/reset unexpectedly, or
  removal/state transitions leave a stale effect or erase the intended response.
- **Inspect:** start trigger, duration/clock, expiry owner, repeat-hit behavior,
  removal, pause, and screen/state transitions. Trace the final presentation
  writer for visible effects.
- **Remedy:** define the response lifecycle at its current owner, including the
  repeat-hit rule and cleanup. Ask about material behavior choices. A visual
  that outlives its source may need separately owned state/entity; use
  [API operations](api-reference.md), [lifecycle.md](lifecycle.md), and
  [presentation ownership](recipes.md#presentation-ownership) rather than
  assuming a dead entity remains renderable.
- **Verify:** exercise start, expiry, a repeated trigger, removal, and relevant
  transitions. Assert state with explicit time; observe the rendered response
  and assess feel separately when required. See [testing.md](testing.md).
- **Excludes:** permanent state changes and discretionary new mechanics. A polish
  request can be satisfied by its observable effect without adding combat rules.

## Input ownership

Trace one action through device polling, platform adapters, the input plugin
(if installed), action mapping, screen gates and the final consumer. Log the
source, player, held state and press edge at each boundary for that action.
A connected pad may be idle. Check which activity claims control, including
whether the first button press also performs the action.

- For one pad exposed by two adapters, verify a press reaches gameplay once.
  Keep per-player ownership separate in local multiplayer.
- Disconnect while holding a direction, reconnect with a different index, then
  switch between two pads and keyboard. Check stale held values, duplicate
  edges, prompt changes and navigation across a screen transition.
- Reproduce selection and edge handling with injected samples. Report physical
  reconnects and platform routing separately when only simulated.

## Custom rendering

For Three.js post-processing, check the installed `renderer3D` options first.
Since 0.25, `renderFrame({ renderer, scene, camera, dt })` replaces the
default draw after synchronization. Keep plugin scene attachment and transform
sync. Route the supplied scene and camera through the custom pass chain once.
A second default draw can overwrite the result.

Create reusable passes outside the frame loop or lazily on first use. Update
targets on resize and release owned resources on teardown. Leave borrowed
renderer resources with their owner. Verify a moving entity, camera changes,
resize and removal in the rendered frame. For older packages inspect the
existing adapter before considering an upgrade.

Keep the last two simulation poses separate from the display. Interpolate
the local display pose using `interpolationAlpha` in post-update before
`transform3DSystems.propagate`. Reset both samples on teleport and resume.
Keep a stable group for replacing content and a separate component for
owned assets. Preserve the renderer's detach callback and release shared
assets only after their last user. See the
[Three.js example](https://github.com/DeeGeeGames/ecspresso/tree/master/examples/renderer-3d).

## Simulation clocks

Identify which clock drives each state change. A frame can run zero or
several fixed steps. Consume a press once even across multiple steps, and
keep it pending if gameplay needs it on a frame with no step. Integrate
simulation with fixed `dt`. Choose a separate clock for menu animation or
wall-time deadlines when appropriate.

In 0.26, compare `completedFixedSteps` before and after `world.update(dt)`.
It advances after each completed fixed step and command playback. Within
the step, systems see the previous count. Discarded time and interrupted
steps do not count. `currentTick` counts completed outer updates.
Disabled gameplay groups do not stop the world counter.

Reproduce with two half steps followed by a multi-step frame. Check the
counter delta and the gameplay state independently. Repeat across
[pause and resume](recipes.md#pause-consistency) and check effect expiry.

## Incremental adoption

- Keep plain TypeScript when the existing loop already covers timing and
  cleanup. Use standalone `findPath` from `ecspresso/plugins/ai/pathfinding`
  to replace route search without transferring movement to a plugin.
- Use [one domain step](#one-domain-step) when the world can own fixed
  timing and catch-up. A later driver may react to an earlier move. Splitting
  all decisions from movement is a behavior change.
- Give independent lifetimes to optional traffic or views. A crossing
  vessel can despawn without replacing battle state. Let input, physics,
  collision and health plugins cooperate when their shared schedule removes
  real coordination work. Avoid proxy state or migrations based on count.
- Keep one authority and one frame loop. Retain a custom draw when the
  game owns presentation. Replay the same commands and seed, compare IDs,
  state and effects on every step through zero-step and catch-up frames,
  remove a view and check the next step. See
  [Relay yard](https://github.com/DeeGeeGames/ecspresso/tree/master/examples/relay-yard)
  and the [architecture guide](https://github.com/DeeGeeGames/ecspresso/blob/master/docs/architecture.md).
  Check installed exports before using newer helpers and
  [suggest reusable improvements](SKILL.md#suggest-upstream-improvements)
  when a game still duplicates significant infrastructure.

## One domain step

Keep an ordered array in a resource when one operation owns the collection
and its members always advance together. Call that operation directly in
a headless check and from a single fixed system in the application. Give
optional displays independent entities. Removing a display should leave the
next simulation step intact. Use separate systems for independent gates,
queries or phases. Share phase defaults with `systemScope` and order
same-phase consumers with `.after(producerRef)`.

Compare every step, including intermediate deliveries during catch-up.
An immediate spawn can enter a later query in the same step. A queued spawn
appears after playback, potentially before another step in the same frame.
Event handlers run synchronously. See the
[conveyor example](https://github.com/DeeGeeGames/ecspresso/tree/master/examples/conveyor).
