# Choosing how much ECSpresso to use

Start with a responsibility the application would otherwise maintain.
Check the installed version, public declarations and changelog before
depending on an example from the repository.

| If the game needs… | Start with | What it saves |
| --- | --- | --- |
| A short, ordered update and a custom draw | Plain TypeScript | No second representation to synchronize |
| A route, line of sight or nearby objects | A standalone utility | Reuse search, intersection or grid logic without creating a world |
| A roster whose members act in order, plus fixed timing | One resource and one fixed system | The world accumulates time, limits catch-up and runs the step |
| Traffic or views that enter and leave independently | Entities and targeted queries | Membership, cleanup and per-view updates follow lifetime |
| Contacts, damage and controls that share a schedule | Interacting plugins and application systems | Reuse input buffering, transforms, collision and health handling |

## Preserve the rule that determines the result

Suppose a leading cart advances and two followers enter the newly vacated
bays, all in one tick. Splitting decisions from movement changes which bays
appear free. A later driver in a battle can likewise react to an earlier
driver's movement. Preserve that order unless changing it is a gameplay
decision. A large roster alone gives no reason to create an entity per row.
The [collection guide](performance.md) compares ways of owning those records.

Use standalone A* if the roster already has positions and destinations.
For example, this route around a blocked cell needs no steering or renderer.

```typescript
import { createNavGrid, findPath } from 'ecspresso/plugins/ai/pathfinding';

const map = createNavGrid({ width: 3, height: 2 });
map.cells[1] = 0;
const route = findPath(map, 0, 2); // [0, 3, 4, 5, 2]
```

For a battle with a fixed roster, a route is just data for the next ordered
move. For a ship that occasionally meets a crossing tender, keep combat
in the battle resource and spawn a passage entity only during the crossing.
Run its fork decision after combat if a hit on that tick can change its
route. For a platform fighter, input edges, fixed movement, collision
layers, projectiles and health can share entities. Let the game decide
whether a beam stops at a wall. These patterns also appear in
[Rig Assault](https://github.com/DeeGeeGames/playground/tree/master/games/rig-assault),
[Dreadwake](https://github.com/DeeGeeGames/playground/tree/master/games/dreadwake)
and [Power Up](https://github.com/DeeGeeGames/playground/tree/master/games/power-up).

## Add one layer and compare

1. Preserve the original domain IDs, starting state, random seed and
   per-step commands. Run the old step directly and the new path with the
   same inputs. Compare ordered state and effects **after every step**.
   Stop at the first difference and report its command. Two runs can
   converge to the same final score after different intermediate hits.
2. Include two half steps and a multi-step frame. Check command playback,
   the catch-up cap and the first step after a pause. The
   [Conveyor replay](https://github.com/DeeGeeGames/ecspresso/blob/master/examples/conveyor/replay.ts)
   shows why checking only the final frame misses a divergence.
3. Keep one authoritative simulation and one frame loop. Try the
   [Relay yard example](https://ecspresso.deegeegames.com/examples/relay-yard/).
   Remove a view, advance, then restore it. The same cart still moves and
   intercepts a scan. Its visual entity can get a new ID without changing
   its domain ID. The application finishes the beam in its own render
   pass. See the [source and headless replay](https://github.com/DeeGeeGames/ecspresso/tree/master/examples/relay-yard)
   and [Three.js ownership example](https://github.com/DeeGeeGames/ecspresso/tree/master/examples/renderer-3d).
4. Keep an existing custom renderer if it owns the required camera, effects
   or draw order. Avoid copying state solely to satisfy a plugin. Compare
   whole-frame costs including synchronization in quiet and busy scenes.
   For substantial reusable workarounds, follow the
   [upstream suggestion guidance](https://github.com/DeeGeeGames/ecspresso/blob/master/skills/ecspresso/SKILL.md#suggest-upstream-improvements).

See [pathfinding](pathfinding.md), [3D casts](collision-queries3D.md) and
[standalone spatial indexes](spatial-index.md) for more plain-data operations.
