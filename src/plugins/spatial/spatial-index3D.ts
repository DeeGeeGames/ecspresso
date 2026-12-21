/**
 * Spatial Index 3D Plugin for ECSpresso
 *
 * Provides a uniform-grid spatial hash for broadphase collision detection
 * and proximity queries in 3D. Rebuilds the grid each frame from entity
 * transforms. Replaces O(n²) brute-force with O(n·d) where d = local density.
 *
 * Standalone usage: queryBox / queryRadius for proximity queries.
 * Automatic acceleration: collision3D and physics3D plugins detect the
 * spatialIndex3D resource at runtime and use it for broadphase when present.
 */

import { systemGroupFor, type GroupOption, type GroupOptions } from '../../utils/plugin-group';
import { definePlugin, defineSystemRef, type SystemOrderingOptions } from 'ecspresso';
import type { Transform3DComponentTypes } from './transform3D';
import {
	type SpatialEntry3D,
	type SpatialHashGrid3D,
	type SpatialIndex3D,
	createGrid3D,
	clearGrid3D,
	insertEntity3D,
	gridQueryBox3D,
	gridQueryRadius3D,
	getLiveEntry3D,
} from '../../utils/spatial-hash3D';

// ==================== Collider Component Types ====================

/**
 * 3D axis-aligned bounding box collider component.
 * Defined here (spatial layer) so collision3D can import rather than redefine.
 */
export interface AABB3DCollider {
	width: number;
	height: number;
	depth: number;
	offsetX?: number;
	offsetY?: number;
	offsetZ?: number;
}

/**
 * Sphere collider component.
 * Defined here (spatial layer) so collision3D can import rather than redefine.
 */
export interface SphereCollider {
	radius: number;
	offsetX?: number;
	offsetY?: number;
	offsetZ?: number;
}

export interface Spatial3DColliderComponentTypes {
	aabb3DCollider: AABB3DCollider;
	sphereCollider: SphereCollider;
}

// ==================== Resource API ====================

export interface SpatialIndex3DResourceTypes {
	spatialIndex3D: SpatialIndex3D;
}

function createSpatialIndex3DResource(grid: SpatialHashGrid3D): SpatialIndex3D {
	return {
		grid,
		queryBox(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): number[] {
			const out: number[] = [];
			gridQueryBox3D(grid, minX, minY, minZ, maxX, maxY, maxZ, out);
			return out;
		},
		queryBoxInto(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, result: number[], minId?: number): void {
			gridQueryBox3D(grid, minX, minY, minZ, maxX, maxY, maxZ, result, minId);
		},
		queryRadius(cx: number, cy: number, cz: number, radius: number): number[] {
			const out: number[] = [];
			gridQueryRadius3D(grid, cx, cy, cz, radius, out);
			return out;
		},
		queryRadiusInto(cx: number, cy: number, cz: number, radius: number, result: number[]): void {
			gridQueryRadius3D(grid, cx, cy, cz, radius, result);
		},
		getEntry(entityId: number): SpatialEntry3D | undefined {
			return getLiveEntry3D(grid, entityId);
		},
	};
}

// ==================== Component Types ====================

type SpatialIndex3DComponentTypes = Transform3DComponentTypes & Spatial3DColliderComponentTypes;

// ==================== Plugin Options ====================

export type SpatialIndex3DPhase = 'fixedUpdate' | 'postUpdate';
const systemLabels = {
	fixedUpdate: 'spatial-index3D-rebuild-fixedUpdate',
	postUpdate: 'spatial-index3D-rebuild-postUpdate',
} as const satisfies Record<SpatialIndex3DPhase, string>;

/** Rebuild references are bound only for phases selected by the factory. */
export const spatialIndex3DSystems = Object.freeze({
	rebuild: Object.freeze({
		fixedUpdate: defineSystemRef('spatialIndex3D.rebuild.fixedUpdate'),
		postUpdate: defineSystemRef('spatialIndex3D.rebuild.postUpdate'),
	}),
});

const defaultGroup = 'spatialIndex3D';

export interface SpatialIndex3DPluginOptions<G extends GroupOption = GroupOption<typeof defaultGroup>> {
	/** Cell size for the spatial hash grid (default: 64) */
	cellSize?: number;
	/** System group name (default: 'spatialIndex3D') */
	systemGroup?: G | undefined;
	/** Priority for rebuild systems (default: 2000, before collision) */
	priority?: number;
	/**
	 * Phases to register rebuild systems in (default: ['fixedUpdate', 'postUpdate']).
	 *
	 * When both phases are registered, the `postUpdate` rebuild is
	 * automatically skipped on cycles where:
	 *   1. The `fixedUpdate` rebuild already ran this cycle, AND
	 *   2. No entity hierarchy exists.
	 *
	 * In flat-hierarchy scenes `transform3d-propagation` copies
	 * `localTransform3D → worldTransform3D` unchanged, so the postUpdate
	 * grid would duplicate the fixedUpdate one. The skip is automatic
	 * and re-engages once any parent relationship is set, or whenever
	 * `fixedUpdate` doesn't run that cycle (sub-fixed-DT frames).
	 *
	 * Edge case: if you write to `worldTransform3D` directly between
	 * phases without using `transform3d-propagation` or entity hierarchy,
	 * the auto-skip will leave your writes unindexed. Set
	 * `phases: ['postUpdate']` explicitly to bypass the auto-skip.
	 */
	phases?: ReadonlyArray<SpatialIndex3DPhase>;
	/** Per-phase constraints; keys for unregistered phases are rejected. */
	ordering?: Partial<Record<SpatialIndex3DPhase, SystemOrderingOptions>>;
}

// ==================== Plugin Factory ====================

/**
 * Create a 3D spatial index plugin for ECSpresso.
 *
 * Provides a uniform-grid spatial hash that accelerates 3D collision detection.
 * When installed alongside the collision3D or physics3D plugins, they
 * automatically use the spatial index for broadphase instead of O(n²)
 * brute-force.
 *
 * Also provides proximity query methods for game logic (e.g. "find all
 * enemies within 200 units").
 *
 * @example
 * ```typescript
 * const ecs = ECSpresso.create()
 *   .withPlugin(createTransform3DPlugin())
 *   .withPlugin(createCollision3DPlugin({ layers }))
 *   .withPlugin(createSpatialIndex3DPlugin({ cellSize: 128 }))
 *   .build();
 *
 * // Proximity query in a system:
 * const si = ecs.getResource('spatialIndex3D');
 * const nearby = si.queryRadius(playerX, playerY, playerZ, 200);
 * ```
 */
export function createSpatialIndex3DPlugin<const G extends GroupOption = GroupOption<typeof defaultGroup>>(
	...args: GroupOptions<SpatialIndex3DPluginOptions<G>, G, typeof defaultGroup>
) {
	const [options] = args;
	const systemGroup = systemGroupFor<G, typeof defaultGroup>(defaultGroup, args);
	const {
		cellSize = 64,
		priority = 2000,
		phases = ['fixedUpdate', 'postUpdate'] as const,
		ordering,
	} = options ?? {};

	Object.keys(ordering ?? {}).forEach(phase => {
		if (phases.some(registered => registered === phase)) return;
		throw new Error(`Spatial index ordering configured for unregistered phase "${phase}".`);
	});

	return definePlugin('spatialIndex3D')
		.withComponentTypes<SpatialIndex3DComponentTypes>()
		.withResourceTypes<SpatialIndex3DResourceTypes>()
		.withLabels(...Object.values(systemLabels))
		.withGroups(systemGroup)
		.install((world) => {
			const grid = createGrid3D(cellSize);
			const resource = createSpatialIndex3DResource(grid);

			world.addResource('spatialIndex3D', resource);

			// Flag flipped true by the fixedUpdate rebuild; checked + reset by the
			// postUpdate rebuild to detect whether fixedUpdate ran this cycle.
			// Lets postUpdate auto-skip when its grid would duplicate fixedUpdate's
			// in flat-hierarchy scenes — without breaking sub-fixed-DT frames
			// where only postUpdate runs.
			let fixedRebuildRanThisCycle = false;

			// Register a rebuild system for each requested phase
			for (const phase of phases) {
				const transformComponent = phase === 'fixedUpdate' ? 'localTransform3D' : 'worldTransform3D';
				const isPostUpdate = phase === 'postUpdate';

				world
					.addSystem(systemLabels[phase])
					.withRef(spatialIndex3DSystems.rebuild[phase])
					.before(...ordering?.[phase]?.before ?? [])
					.after(...ordering?.[phase]?.after ?? [])
					.setPriority(priority)
					.inPhase(phase)
					.inGroup(systemGroup)
					.addQuery('aabbWith', {
						with: [transformComponent, 'aabb3DCollider'],
					})
					.addQuery('sphereOnly', {
						with: [transformComponent, 'sphereCollider'],
						without: ['aabb3DCollider'],
					})
					.runWhenEmpty()
					.setProcess(({ queries, ecs }) => {
						if (isPostUpdate) {
							const ranFixed = fixedRebuildRanThisCycle;
							fixedRebuildRanThisCycle = false;
							// Skip only when fixedUpdate populated the grid this
							// cycle AND no hierarchy exists (so worldTransform3D
							// equals localTransform3D — identical grid data).
							if (ranFixed && !ecs.entityManager.hasHierarchy) return;
						}

						clearGrid3D(grid);

						// AABB-precedence: aabbWith covers both aabb-only AND
						// entities carrying both colliders. Sphere-only is its own
						// query. Matches collision3D / physics3D semantic.
						for (const entity of queries.aabbWith) {
							const transform = entity.components[transformComponent];
							const { aabb3DCollider } = entity.components;
							insertEntity3D(
								grid, entity.id,
								transform.x + (aabb3DCollider.offsetX ?? 0),
								transform.y + (aabb3DCollider.offsetY ?? 0),
								transform.z + (aabb3DCollider.offsetZ ?? 0),
								aabb3DCollider.width / 2, aabb3DCollider.height / 2, aabb3DCollider.depth / 2,
							);
						}

						for (const entity of queries.sphereOnly) {
							const transform = entity.components[transformComponent];
							const { sphereCollider } = entity.components;
							const r = sphereCollider.radius;
							insertEntity3D(
								grid, entity.id,
								transform.x + (sphereCollider.offsetX ?? 0),
								transform.y + (sphereCollider.offsetY ?? 0),
								transform.z + (sphereCollider.offsetZ ?? 0),
								r, r, r,
							);
						}

						if (!isPostUpdate) fixedRebuildRanThisCycle = true;
					});
			}
		});
}
