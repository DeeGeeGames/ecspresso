# Queries

## Query Type Utilities

Extract entity types from queries to create reusable helper functions:

```typescript
import ECSpresso, { createQueryDefinition, type QueryResultEntity } from 'ecspresso';

interface Components {
  position: { x: number; y: number };
  velocity: { x: number; y: number };
  frozen: boolean;
}

const world = ECSpresso.create().withComponentTypes<Components>().build();

// Create reusable query definitions
const movingQuery = createQueryDefinition({
  with: ['position', 'velocity'],
  mutates: ['position'],
  without: ['frozen']
});

// Extract entity type for helper functions
type MovingEntity = QueryResultEntity<Components, typeof movingQuery>;

function updatePosition(entity: MovingEntity, deltaTime: number) {
  entity.components.position.x += entity.components.velocity.x * deltaTime;
  entity.components.position.y += entity.components.velocity.y * deltaTime;
}

// Use in systems
world.addSystem('movement')
  .addQuery('entities', movingQuery)
  .setProcess(({ queries, dt }) => {
    for (const entity of queries.entities) {
      updatePosition(entity, dt);
    }
  });
```

The helper can update `position` because the query declares it in `mutates`.
Removing that declaration makes the write a type error. For conditional
writes, see [Migrating system writes](./systems.md#migrating-system-writes).

## Reactive Queries

Get callbacks when entities enter or exit a query match. Unlike regular queries that you poll during `update()`, reactive queries push notifications when the entity's components change:

```typescript
world.addReactiveQuery('enemies', {
  with: ['position', 'enemy'],
  without: ['dead'],
  onEnter: ({ entity, ecs }) => {
    console.log(`Enemy ${entity.id} appeared at`, entity.components.position);
    spawnHealthBar(ecs, entity.id);
  },
  onExit: ({ entityId, ecs }) => {
    // Receives ID since entity may already be removed
    console.log(`Enemy ${entityId} gone`);
    removeHealthBar(ecs, entityId);
  },
});

// Triggers onEnter: spawning matching entity, adding required component, removing excluded component
const enemy = world.spawn({ position: { x: 0, y: 0 }, enemy: true }); // onEnter fires

// Triggers onExit: removing required component, adding excluded component, removing entity
world.entityManager.addComponent(enemy.id, 'dead', true); // onExit fires

// Existing matching entities trigger onEnter when query is added
// Component replacement does NOT trigger enter/exit (match status unchanged)

// Remove reactive query when no longer needed
world.removeReactiveQuery('enemies'); // returns true if existed
```

If a plugin declares query names, the built world and its callbacks check
string keys against those names. For a query you add later, create one
reference and share it between registration and removal.

```typescript
import { defineReactiveQueryRef } from 'ecspresso';

const enemies = defineReactiveQueryRef('enemies');
world.addReactiveQuery(enemies, { with: ['enemy'], onEnter: showEnemy });
world.removeReactiveQuery(enemies);
```

Each reference accepts one live registration per world. Remove it before
rebinding. Another reference named `enemies` and the string `'enemies'` are
independent keys. Plugin uninstall removes the plugin's own registrations.
Direct application registrations with string keys retain their replacement
behavior.
