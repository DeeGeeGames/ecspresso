# Independent gameplay time

**Timing decision for [#11](https://github.com/DeeGeeGames/ecspresso/issues/11)** — preserve the exact credit earned before pause. Gameplay gets its own fixed-step remainder. This is a design for future implementation. The current [world update](https://github.com/DeeGeeGames/ecspresso/blob/master/src/ecspresso.ts) has one fixed accumulator.

## Why the remainder matters

Use an interval of 1/8 s. Play for 1/16 s, push Pause for 2/16 s, push Settings for 3/16 s, then pop Settings and stay paused for 2/16 s. Only the final pop resumes play. The world and UI have advanced 8/16 s, completed four steps and have no credit left. Gameplay has advanced 1/16 s and completed zero steps. Its entities still have the same IDs.

- Gating whole world ticks makes gameplay wait another 1/8 s. Its first step runs at wall time 10/16 s.
- Freezing gameplay credit makes the first step due after another 1/16 s, at 9/16 s. There is **no world step** then. Gameplay alpha goes from 0.5 to 0 while world alpha goes from 0 to 0.5.

A single scheduled clock cannot provide both deadlines. Keeping fractional credit but checking it only at world ticks still delays a due step.

## Slow motion trace

The application can already drive a separate battle simulation with `battle.update(realDt * rate)`, skipping zero time and advancing UI separately. This is a good fit for an isolated simulation. Scaling the entire shared world also slows its camera, controls and menus. Disabling the timer group freezes **both** kinds of timer in that world.

To reproduce the table with today's API, initialize two worlds with a 1/8 s fixed interval and an active long-duration pre-update timer each. Feed the first real time and the second scaled time, skipping zero. For the shared alternative, add the current rate to a counter at each real-time fixed tick, consuming one unit per gameplay step. Read timer elapsed time, completed steps and alpha after each update. A second unscoped timer in the first world tracks UI throughout.

Each duration and timer below is in **1/32 s**. Steps are cumulative. Each step advances exactly 4/32 s. Parentheses show the fraction of the next step earned. The first full-speed step starts and ends with zero credit.

| Real duration | Rate | UI timer | Game timer | World steps (alpha) | Independent game steps (alpha) | Shared ticks (credit) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 | 1 | 4 | 4 | 1 (0) | 1 (0) | 1 (0) |
| 8 | ¼ | 12 | 6 | 3 (0) | 1 (½) | 1 (½) |
| 14 | pause | 26 | 6 | 6 (½) | 1 (½) | 1 (½) |
| 6 | ¼ | 32 | 7½ | 8 (0) | 1 (⅞) | 2 (0) |
| 2 | ¼ | 34 | 8 | 8 (½) | 2 (0) | 2 (0) |
| 4 | ¼ | 38 | 9 | 9 (½) | 2 (¼) | 2 (¼) |
| 2 | 1 | 40 | 11 | 10 (0) | 2 (¾) | 3 (¼) |
| 1 | 1 | 41 | 12 | 10 (¼) | 3 (0) | 3 (¼) |

Quarter speed earns 1/16 s in 1/4 s. After the pause it takes another 1/4 s at that rate to complete a step. Counting shared ticks completes it after only 3/16 s because part of the first tick elapsed under pause. On return to full speed with 1/32 s saved, gameplay needs 3/32 s. The next world tick is only 2/32 s away. Frame timers can scale correctly even when shared fixed ticks disagree with them.

## Proposed participation

Use an explicit gameplay clock owned by the world. Assign the combat system to it. Assign the reload timer, engine tween and patrol coroutine entities to it too. Leave the menu timer, hover tween and menu coroutine unassigned. Pausing that **one clock** freezes combat and the three selected entities. Resuming restores the previous rate and remainder. No despawn, re-registration or manual adjustment of individual elapsed values is needed.

- Unassigned systems and entities retain world time. A participating plugin selects the clock of each entity before advancing it. All timer slots on one entity share a clock. Split different time domains onto different entities. Preserve inactive slots and pending coroutine waits.
- Spawns inside explicitly clocked work inherit that clock unless explicitly assigned, including an explicit choice of world time. Capture this on enqueue for deferred spawns. Outside such work the default is world time. A parent or a pushed screen alone implies no clock. The existing `spawn` screen scope controls removal and `systemScope` supplies registration defaults.
- Physics needs a consistent simulation island. Keep integration, collision, resolution and index rebuilding together on the same schedule. Exclude cross-clock body pairs until their synchronization is defined. Gameplay animation can opt in per entity. Presentation, camera, rendering, device polling and UI remain on real time. Audio pause and pitch belong to the application.
- Filter ineligible rows **before** invoking plugin code or collecting declared writes. Skip the entire gated system before query preparation. For mixed queries, publish changes only for participating rows, including writes before a throw. Keep last-seen change cursors per participating clock so UI runs cannot consume gameplay changes. A skipped timer must not clear its completion flag or mark itself changed.

## Proposed scheduling rules

1. Pin the processing schedule and current screen at frame start as today. Sample each positive rate once for that frame. Variable phases receive scaled seconds for participating work. Accumulate those seconds separately. A nonzero rate change during the first of three full-speed catch-up steps leaves all three at 1/8 s each. The next 1/8 s frame at quarter speed earns 1/32 s. Never shrink the fixed interval.
2. Merge due fixed steps by their real-time deadlines within the frame. A tie runs the world first, then clocks in registration order. Preserve ordinary phase ordering and priority inside each step. Play commands FIFO after **each** step and at the usual variable phase boundaries. Commands already issued survive a pause. Cross-clock consumers see changes after playback. Do not imply an ordering edge can make another clock due.
3. Keep `world.completedFixedSteps` and `world.interpolationAlpha` exclusive to world steps. Give each clock its own count and alpha. Apply the world’s configured catch-up limit independently to each accumulator, mirroring its current overflow rule of discarding remaining debt when a whole step is still due at the cap. Report discarded time per clock. Pausing never spends the saved fraction. Draw once after all steps, interpolating gameplay from its own samples and frozen alpha.
4. Pause is an immediate gate. A running callback finishes. Recheck eligibility before each later participating call, including other entities in a mixed pass. If gameplay pauses in step one of three, close that started step, play its commands and count it once. Discard the unelapsed portion of the frame for gameplay. Its remainder at that step boundary is zero. The other two world ticks still run. Earlier variable callbacks such as pre-update timers have already received their frame delta and are not rolled back. Use fixed timers for exact step alignment. If paused before the first step, retain pre-frame credit and admit no new time.
5. Screen and group gates compose with clock eligibility. Pushing a screen alone leaves the frame’s processing selection intact. Group checks and [event delivery](https://github.com/DeeGeeGames/ecspresso/blob/master/src/ecspresso.ts) use live eligibility. Skip clocked handlers during pause without replay. Unscoped handlers keep receiving events. A group gate alone does not freeze time.

## Input and asynchronous resume

Close gameplay input and pause synchronously before starting the overlay transition. Clear pending gameplay actions at entry. Keep the gate closed through nested overlays. [Screen restoration](https://github.com/DeeGeeGames/ecspresso/blob/master/src/screen-manager.ts) precedes the awaited resume hook. A current-screen check can therefore admit menu taps while that hook waits. On failure stay paused. At the final successful `onScreenResume('playing', …)`, clear queued gameplay actions **before** reopening input and resuming the clock, with no await between them. Reopen for the next frame only. End-of-frame resource observation is too late.

Today an application can call `inputControls(input).reset()` at those boundaries and keep the gameplay group disabled through the wait. Reset affects the entire input instance. Separate menu input if it must survive that reset. For future clock-aware delivery, identify a fixed sample by clock and completed-step count. Queue gameplay edges and accumulated movement until the first eligible gameplay step, deliver once to all its readers, and never replay them on later catch-up steps. Poll menus every frame. Neutral requirements remain a device policy.

Start implementation validation with two timer entities in one plugin, one clocked and one unassigned. Check the traces above, nested and failed asynchronous resume, event delivery, skipped marks, commands and capped frames. Then add tween, coroutine and physics cases before changing the [pause example](https://github.com/DeeGeeGames/ecspresso/tree/master/examples/screens), migration notes, changelog and consumer guidance.
