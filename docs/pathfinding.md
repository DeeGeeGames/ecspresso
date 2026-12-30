# Choosing an A* search budget

Use `findPath` for a cell path or `null`. When deciding whether to retry,
use `findPathDetailed` instead. Both run the same search once, with the
same cost ordering, blocked cells, goal tolerance and default 10,000-node
budget. No world or steering plugin is needed.

```typescript
import { createNavGrid, findPathDetailed } from 'ecspresso/plugins/ai/pathfinding';

const grid = createNavGrid({ width: 6, height: 1 });
const result = findPathDetailed(grid, 0, 5, { maxNodesExpanded: 2 });
if (result.status === 'found') {
  console.log(result.path.map(grid.cellToWorld));
} else if (result.status === 'budgetExhausted') {
  console.log('Consider a larger budget', result.nodesExpanded, result.maxNodesExpanded);
} else {
  console.log(result.status);
}
```

- `invalidStart` or `invalidGoal` means a noninteger or out-of-range cell
  index. Validate the start first. Neither consumes an expansion. The ECS
  maps world coordinates through `worldToCell`, which clamps to the grid.
- Each distinct cell taken from the frontier counts once, including the
  start and the accepted goal. Stale heap entries do not count. A blocked
  start is usable. A blocked goal can still have a reachable neighbor
  within `goalTolerance`. The path includes the start and accepted cell.
- `budgetExhausted` means a live candidate remains. A zero budget stops
  even at the goal. The sixth expansion on this grid reaches cell 5, so a
  limit of six succeeds. Use a nonnegative integer. Fractional limits
  round up, negatives become zero and NaN or positive infinity leave the
  search uncapped, preserving the previous counter comparison.
- `unreachable` means there are no candidates left. Set `grid.cells[3] = 0`
  and a limit of three to see the frontier run out on the last allowed
  expansion. More budget alone cannot cross that wall.

## Scheduled requests

With the transform, steering and pathfinding plugins, each completed
`pathRequest` still schedules its own removal. The plugin supplies
`search` on both events. It is optional in the event type to preserve
existing manual publishers.

```typescript
world.eventBus.subscribe('pathBlocked', ({ entityId, search }) => {
  if (search?.status === 'budgetExhausted') {
    console.log(entityId, search.nodesExpanded, search.maxNodesExpanded);
  }
});
world.eventBus.subscribe('pathFound', ({ path, search }) => {
  console.log(path.length, search?.nodesExpanded);
});
```

Waypoints omit the starting cell. A request deferred by `maxRequestsPerFrame`
keeps its component and produces no event or statistics yet. The application
decides whether and when to retry after command playback.
