import { expect, describe, test } from 'bun:test';
import ECSpresso from './ecspresso';
import { QueryResultEntity, createQueryDefinition } from './types';
import type { WorldConfigFrom } from './type-utils';

interface Components {
	position: { x: number; y: number };
	velocity: { x: number; y: number };
	sprite: { url: string };
	health: { value: number };
	dead: true;
	player: true;
}

describe('Query Type Utilities', () => {
	test('QueryResultEntity should extract correct entity type from query definition', () => {
		// Define a query using the new pattern
		const movingEntitiesQuery = createQueryDefinition({
			with: ['position', 'velocity'],
			mutates: ['position'],
			without: ['dead']
		});

		// Extract the entity type
		type MovingEntity = QueryResultEntity<Components, typeof movingEntitiesQuery>;

		// Helper function that uses the extracted type
		function updatePosition(entity: MovingEntity, deltaTime: number) {
			// TypeScript should know these components exist and are the correct types
			entity.components.position.x += entity.components.velocity.x * deltaTime;
			entity.components.position.y += entity.components.velocity.y * deltaTime;

			// TypeScript should know these components are optional
			if (entity.components.health) {
				world.mutateComponent(entity.id, 'health', health => { health.value -= 1; });
			}

			// TypeScript should prevent access to excluded components
			// @ts-expect-error - 'dead' component should not be accessible
			const _deadStatus = entity.components.dead;
		}

		// Create an ECS world and test the integration
		const world = new ECSpresso<WorldConfigFrom<Components>>();

		world.addSystem('movement')
			.addQuery('entities', movingEntitiesQuery)
			.setProcess(({ queries, dt }) => {
				for (const entity of queries.entities) {
					// This should work seamlessly with our helper function
					updatePosition(entity, dt);
				}
			});

		// Create test entity
		const entity = world.spawn({
			position: { x: 0, y: 0 },
			velocity: { x: 10, y: 5 },
			health: { value: 100 }
		});

		// Update and verify
		world.update(1);
		const position = world.entityManager.getComponent(entity.id, 'position');
		expect(position).toEqual({ x: 10, y: 5 });

		const health = world.entityManager.getComponent(entity.id, 'health');
		expect(health?.value).toBe(99);
	});

	test('should work with complex queries including multiple with/without clauses', () => {
		const playerQuery = createQueryDefinition({
			with: ['position', 'sprite', 'player'],
			without: ['dead']
		});

		type PlayerEntity = QueryResultEntity<Components, typeof playerQuery>;

		function renderPlayer(entity: PlayerEntity) {
			// Should have access to required components
			const pos = entity.components.position;
			const sprite = entity.components.sprite;
			const isPlayer = entity.components.player;

			// Should have optional access to other components
			if (entity.components.health) {
				// Health is optional
			}

			// Should not have access to excluded components
			// @ts-expect-error - 'dead' component should not be accessible
			const _deadStatus = entity.components.dead;

			return { pos, sprite, isPlayer };
		}

		const world = new ECSpresso<WorldConfigFrom<Components>>();

		world.addSystem('playerRenderer')
			.addQuery('players', playerQuery)
			.setProcess(({ queries }) => {
				for (const entity of queries.players) {
					renderPlayer(entity);
				}
			});

		// Test it works
		expect(() => {
			const player = world.spawn({
				position: { x: 0, y: 0 },
				sprite: { url: 'player.png' },
				player: true
			});
			world.update(1);
			// Use the player variable to avoid TS warning
			expect(player.id).toBeGreaterThan(0);
		}).not.toThrow();
	});

	test('should work with inline query definitions', () => {
		// You can also use QueryResultEntity with inline definitions
		type RenderableEntity = QueryResultEntity<Components, {
			with: ['position', 'sprite'];
			without: ['dead'];
		}>;

		function render(entity: RenderableEntity) {
			// Required components should be guaranteed
			const x = entity.components.position.x;
			const y = entity.components.position.y;
			const sprite = entity.components.sprite.url;

			return { x, y, sprite };
		}

		// This should compile without issues
		expect(typeof render).toBe('function');
	});

	test('QueryResultEntity with optional components', () => {
		const _query = {
			with: ['position'],
			without: ['dead'],
			optional: ['health', 'velocity'],
		} as const;

		type Entity = QueryResultEntity<Components, typeof _query>;

		function process(entity: Entity) {
			// Required: position is guaranteed
			const pos: { x: number; y: number } = entity.components.position;

			// Optional: health and velocity are T | undefined
			const hp: { value: number } | undefined = entity.components.health;
			const vel: { x: number; y: number } | undefined = entity.components.velocity;

			// Excluded: dead is not accessible
			// @ts-expect-error - 'dead' component should not be accessible
			const _d = entity.components.dead;

			return { pos, hp, vel };
		}

		expect(typeof process).toBe('function');
	});

	test('QueryResultEntity with parentHas (no effect on return type)', () => {
		const _query = {
			with: ['position'],
			parentHas: ['sprite'],
		} as const;

		type Entity = QueryResultEntity<Components, typeof _query>;

		function process(entity: Entity) {
			// position is guaranteed
			const pos: { x: number; y: number } = entity.components.position;
			return pos;
		}

		expect(typeof process).toBe('function');
	});

	test('createQueryDefinition should preserve exact types', () => {
		const query1 = createQueryDefinition({
			with: ['position']
		});

		const query2 = createQueryDefinition({
			with: ['position', 'velocity'],
			without: ['dead', 'player']
		});

		// Types should be preserved exactly
		type Entity1 = QueryResultEntity<Components, typeof query1>;
		type Entity2 = QueryResultEntity<Components, typeof query2>;

		// This test mainly verifies the types compile correctly
		expect(query1.with).toEqual(['position']);
		expect(query2.with).toEqual(['position', 'velocity']);
		expect(query2.without).toEqual(['dead', 'player']);

		// Use the types to avoid TS warnings - just verify they compile
		const checkType1: Entity1 = {} as Entity1;
		const checkType2: Entity2 = {} as Entity2;
		expect(typeof checkType1).toBe('object');
		expect(typeof checkType2).toBe('object');
	});
});
