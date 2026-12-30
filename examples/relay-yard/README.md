# Relay yard

Run `bun run examples` and open [Relay yard](http://localhost:3000/relay-yard/)
in a WebGL2 browser. Run `bun examples/relay-yard/replay.ts` without a browser.
Use `bun run check:examples:consumer` to check the public package imports.

## Try one tick

1. Restart, pause and press Step. Each press advances one half-second tick.
   From the initial bays 01, 00, 15 the first move gives 02, 01, 00.
   Orange A frees bay 01, teal B takes it immediately and yellow C takes 00.
   Deciding all three moves before applying any would strand both followers.
2. Hold A and step. No cart moves, but the scanner continues. Release A
   and step to move all three. Remove B's view. B still occupies its bay,
   moves and can intercept the scanner. Restore its view at its current bay.
3. Resume and restart several times. Look for one canvas, one draw per
   update, three carts and a fresh scanner. The first tick after a restart
   must show a beam ending at B. A miss replaces the previous hit.

## Who owns each part

- [yard.ts](yard.ts) keeps a fixed roster and bay numbers. It takes a command,
  moves in roster order and emits launch and return signals. The standalone
  `firstHit3D` clips the scanner segment to a cart's spherical sensor without
  requiring physics or view entities. This entire step can run directly.
- [schedule.ts](schedule.ts) places the yard in a resource. The world provides
  fixed stepping and catch-up. The dispatch system runs even with no views.
  The receiver pairs the two signals by tick before the frame is drawn.
  A frame with multiple steps displays the last complete beam. A frame with
  no step keeps the preceding one. The receiver never changes gameplay.
- [relay-yard.ts](relay-yard.ts) gives each optional view a cart ID. The
  post-update system writes its pose before transform propagation. The
  renderer attaches and removes groups. The application owns the stage,
  GPU resources and single animation loop. With `startLoop: false`, the
  custom `renderFrame` draws the completed beam and synchronized carts
  together. Restart disposes the world, animation request, listeners,
  observer, GPU resources and canvas before starting a fresh run.
- [replay.ts](replay.ts) runs the direct and scheduled versions with the same
  commands. The assertion inside the step reports the first divergent tick
  and compares all signals, including intermediate returns during catch-up.
  It removes and recreates B's view and checks the yard reference survives.

For smooth poses between steps, see [the Three.js example](../renderer-3d/).
Relay yard uses discrete bays so a stopped frame shows the exact decision.
