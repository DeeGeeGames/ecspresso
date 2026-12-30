/**
 * Spatial Index Plugin for ECSpresso
 *
 * Provides a uniform-grid spatial hash for broadphase collision detection
 * and proximity queries. Replaces O(n²) brute-force with O(n·d) where
 * d = local density.
 *
 * Use createSpatialIndex for application-owned data.
 * Resource usage: queryRect / queryRadius for proximity queries.
 * Automatic acceleration: collision and physics2D plugins detect the
 * spatialIndex resource at runtime and use it for broadphase when present.
 */

import { systemGroupFor, type GroupOption, type GroupOptions } from '../../utils/plugin-group';
import { definePlugin, defineSystemRef, type SystemOrderingOptions } from 'ecspresso';
import type { TransformComponentTypes } from './transform';
import type { CollisionComponentTypes } from '../physics/collision';
import {
	type SpatialEntry,
	type SpatialHashGrid,
	type SpatialIndex,
	createGrid,
	clearGrid,
	insertEntity,
	gridQueryRect,
	gridQueryRadius,
	getLiveEntry,
} from '../../utils/spatial-hash';

export {
	createSpatialIndex, type SpatialItem, type StandaloneSpatialIndex,
} from '../../utils/standalone-spatial-index';

// ==================== Resource API ====================

export interface SpatialIndexResourceTypes {
	spatialIndex: SpatialIndex;
}

function createSpatialIndexResource(grid: SpatialHashGrid): SpatialIndex {
	return {
		grid,
		queryRect(minX: number, minY: number, maxX: number, maxY: number): number[] {
			const out: number[] = [];
			gridQueryRect(grid, minX, minY, maxX, maxY, out);
			return out;
		},
		queryRectInto(minX: number, minY: number, maxX: number, maxY: number, result: number[], minId?: number): void {
			gridQueryRect(grid, minX, minY, maxX, maxY, result, minId);
		},
		queryRadius(cx: number, cy: number, radius: number): number[] {
			const out: number[] = [];
			gridQueryRadius(grid, cx, cy, radius, out);
			return out;
		},
		queryRadiusInto(cx: number, cy: number, radius: number, result: number[]): void {
			gridQueryRadius(grid, cx, cy, radius, result);
		},
		getEntry(entityId: number): SpatialEntry | undefined {
			return getLiveEntry(grid, entityId);
		},
	};
}

// ==================== Component Types ====================

type SpatialIndexComponentTypes =
	TransformComponentTypes & Pick<CollisionComponentTypes<string>, 'aabbCollider' | 'circleCollider'>;

// ==================== Plugin Options ====================

export type SpatialIndexPhase = 'fixedUpdate' | 'postUpdate';
const systemLabels = {
	fixedUpdate: 'spatial-index-rebuild-fixedUpdate',
	postUpdate: 'spatial-index-rebuild-postUpdate',
} as const satisfies Record<SpatialIndexPhase, string>;

/** Rebuild references are bound only for phases selected by the factory. */
export const spatialIndexSystems = Object.freeze({
	rebuild: Object.freeze({
		fixedUpdate: defineSystemRef('spatialIndex.rebuild.fixedUpdate'),
		postUpdate: defineSystemRef('spatialIndex.rebuild.postUpdate'),
	}),
});

const defaultGroup = 'spatialIndex';

export interface SpatialIndexPluginOptions<G extends GroupOption = GroupOption<typeof defaultGroup>> {
	/** Cell size for the spatial hash grid (default: 64) */
	cellSize?: number;
	/** System group name (default: 'spatialIndex') */
	systemGroup?: G | undefined;
	/** Override both rebuild priorities (defaults: 950 fixed, 400 post) */
	priority?: number;
	/**
	 * Phases to register rebuild systems in (default: ['fixedUpdate', 'postUpdate']).
	 *
	 * Fixed snapshots use local transforms after default physics integration.
	 * Post snapshots use world transforms after default propagation, including
	 * flat scenes where resolution or application updates moved a collider.
	 */
	phases?: ReadonlyArray<SpatialIndexPhase>;
	/** Per-phase constraints; keys for unregistered phases are rejected. */
	ordering?: Partial<Record<SpatialIndexPhase, SystemOrderingOptions>>;
}

// ==================== Plugin Factory ====================

/**
 * Create a spatial index plugin for ECSpresso.
 *
 * Provides a uniform-grid spatial hash that accelerates collision detection.
 * When installed alongside the collision or physics2D plugins, they
 * automatically use the spatial index for broadphase instead of O(n²)
 * brute-force.
 *
 * Also provides proximity query methods for game logic (e.g. "find all
 * enemies within 200 units").
 *
 * @example
 * ```typescript
 * const ecs = ECSpresso.create()
 *   .withPlugin(createTransformPlugin())
 *   .withPlugin(createCollisionPlugin({ layers }))
 *   .withPlugin(createSpatialIndexPlugin({ cellSize: 128 }))
 *   .build();
 *
 * // Proximity query in a system:
 * const si = ecs.getResource('spatialIndex');
 * const nearby = si.queryRadius(playerX, playerY, 200);
 * ```
 */
export function createSpatialIndexPlugin<const G extends GroupOption = GroupOption<typeof defaultGroup>>(
	...args: GroupOptions<SpatialIndexPluginOptions<G>, G, typeof defaultGroup>
) {
	const [options] = args;
	const systemGroup = systemGroupFor<G, typeof defaultGroup>(defaultGroup, args);
	const {
		cellSize = 64,
		priority,
		phases = ['fixedUpdate', 'postUpdate'] as const,
		ordering,
	} = options ?? {};

	Object.keys(ordering ?? {}).forEach(phase => {
		if (phases.some(registered => registered === phase)) return;
		throw new Error(`Spatial index ordering configured for unregistered phase "${phase}".`);
	});

	return definePlugin('spatialIndex')
		.withComponentTypes<SpatialIndexComponentTypes>()
		.withResourceTypes<SpatialIndexResourceTypes>()
		.withLabels(...Object.values(systemLabels))
		.withGroups(systemGroup)
		.install((world) => {
			const grid = createGrid(cellSize);
			const resource = createSpatialIndexResource(grid);

			world.addResource('spatialIndex', resource);

			// Register a rebuild system for each requested phase
			for (const phase of phases) {
				const transformComponent = phase === 'fixedUpdate' ? 'localTransform' : 'worldTransform';
				const defaultPriority = phase === 'fixedUpdate' ? 950 : 400;

				world
					.addSystem(systemLabels[phase])
					.withRef(spatialIndexSystems.rebuild[phase])
					.before(...ordering?.[phase]?.before ?? [])
					.after(...ordering?.[phase]?.after ?? [])
					.setPriority(priority ?? defaultPriority)
					.inPhase(phase)
					.inGroup(systemGroup)
					.addQuery('boxes', {
						with: [transformComponent, 'aabbCollider'],
					})
					.addQuery('circleOnly', {
						with: [transformComponent, 'circleCollider'],
						without: ['aabbCollider'],
					})
					.runWhenEmpty()
					.setProcess(({ queries }) => {
						clearGrid(grid);

						// Like the narrowphase, a box takes precedence when both shapes exist.
						for (const entity of queries.boxes) {
							const transform = entity.components[transformComponent];
							const { aabbCollider } = entity.components;
							const x = transform.x + (aabbCollider.offsetX ?? 0);
							const y = transform.y + (aabbCollider.offsetY ?? 0);
							insertEntity(grid, entity.id, x, y, aabbCollider.width / 2, aabbCollider.height / 2);
						}

						for (const entity of queries.circleOnly) {
							const transform = entity.components[transformComponent];
							const { circleCollider } = entity.components;
							const x = transform.x + (circleCollider.offsetX ?? 0);
							const y = transform.y + (circleCollider.offsetY ?? 0);
							insertEntity(grid, entity.id, x, y, circleCollider.radius, circleCollider.radius);
						}
					});
			}
		});
}
