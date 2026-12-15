# Change tracking and mutation declarations

Read this reference when a feature mutates component data or relies on a
`changed` query.

## Marks and consumers

`spawn`, `addComponent`, and `addComponents` mark affected components
automatically. For a writable reference obtained outside a system query,
mark raw in-place writes explicitly. Inside system queries use the declared
or selective write paths below.

```typescript
position.x += 10;
ecs.markChanged(entityId, 'position');
```

`changed` includes an entity when any listed component was marked since that
system last ran. Each system consumes marks independently. Marks from an earlier
system or phase are visible to later systems in the same frame; marks from a
system that runs later are seen on the consumer's next run.

A `changed` declaration subscribes its components at registration. When at
least one subscription exists, marks for unsubscribed components are discarded.
With no `changed` consumers, tracking defaults to all components so direct
changed queries remain usable. A world with no change consumers can opt out
through `.disableChangeTracking()`.

## Declarative writes

Declare ordinary query-based writes with `mutates`:

```typescript
ecs.addSystem('movement')
  .addQuery('movers', {
    with: ['position', 'velocity'],
    mutates: ['position'],
  })
  .setProcess(({ queries, dt }) => {
    for (const entity of queries.movers) {
      entity.components.position.x += entity.components.velocity.x * dt;
    }
  });
```

## Migrating system writes

System query results are readonly by default. Use the inferred builder
signatures and keep reusable declarations literal with `createQueryDefinition`
or `as const`. Widened arrays and conditional keys cannot prove which writes
will be marked. Give each query and singleton a distinct name. Copy a result
array before sorting it. The world reuses its arrays and reads them again
after the callback to publish changes.

| Access | Write contract | Change marks |
|---|---|---|
| Required value in `mutates` | Writable, including nested data and helper calls | Every matched entity, including no-ops and partial writes on throw |
| Other required, optional or incidental value | Readonly through the query, including nested records and arrays | None from reading |
| `setProcessEach` | Same declarations, one entity at a time | Each visited entity, including one that throws. Return `false` only to assert no write |
| `ecs.mutateComponent` | Select a present component by ID | One mark even on a no-op or exception |
| `ecs.commands.mutateComponent` | Same mutation deferred to playback | On playback, including a partial write before an error |
| Raw world reads, shared aliases and methods | Explicit write intent required | Use `mutateComponent` or call `markChanged` yourself |

For example, migrate a conditional nested write by checking the condition
before requesting mutable access. This leaves other entities unmarked.

```typescript
function advance(box: { nested: { x: number } }) {
  box.nested.x++;
}

world.addSystem('advance-selected')
  .setProcessEach({ with: ['box', 'selected'] }, ({ entity, ecs }) => {
    if (entity.components.selected) ecs.mutateComponent(entity.id, 'box', advance);
  });
```

These are TypeScript access rules. Objects retain their identity. A mutating
method, a retained alias, or a helper accepting a structurally compatible
object can bypass readonly properties. Use the same explicit write paths for
those calls. For raw manual writes that may throw, publish in `finally`.
A disabled system does no work. A batch callback that returns early still
publishes declared marks, so gate paused batches with a group.

## Precise per-entity marking

For a single query, `setProcessEach` may suppress an entity's automatic mark by
returning `false`:

```typescript
ecs.addSystem('propagate')
  .setProcessEach(
    { with: ['localTransform', 'worldTransform'], mutates: ['worldTransform'] },
    ({ entity }) => {
      return copyTransform(
        entity.components.localTransform,
        entity.components.worldTransform,
      );
    },
  );
```

Returning `false` suppresses marking only; it does not undo mutations. Return it
only when no declared component changed. Without `mutates`, the return value has
no marking effect.

For multi-query systems where per-entity precision matters, omit `mutates` and
use `mutateComponent` for the selected entities. Do not broaden
`mutates` to fix a type error until confirming that the write belongs in the
system.
