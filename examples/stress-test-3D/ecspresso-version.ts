import {
	SphereGeometry, MeshLambertMaterial, Mesh, AmbientLight, DirectionalLight,
	BoxGeometry, EdgesGeometry, LineSegments, LineBasicMaterial,
} from 'three';
import ECSpresso from 'ecspresso';
import { createRenderer3DPlugin, createMeshComponents } from 'ecspresso/plugins/rendering/renderer3D';
import { createPhysics3DPlugin, createRigidBody3D, physics3DSystems } from 'ecspresso/plugins/physics/physics3D';
import { defineCollisionLayers, createSphereCollider } from 'ecspresso/plugins/physics/collision3D';
import { createSpatialIndex3DPlugin, spatialIndex3DSystems } from 'ecspresso/plugins/spatial/spatial-index3D';
import { createCamera3DPlugin } from 'ecspresso/plugins/spatial/camera3D';
import { COLORS, STEP } from '../stress-test/shared';
import { BOX_HALF, CELL_SIZE, DRAG, RADIUS, RESTITUTION, createSphereScene, type SceneOptions } from './spheres';

const axes = ['x', 'y', 'z'] as const;

export async function startECSpresso(options: SceneOptions) {
	const { indexed } = options;
	const timings = new URLSearchParams(location.search).has('timings');
	const layers = defineCollisionLayers({ ball: ['ball'] });
	const builder = ECSpresso.create()
		.withFixedTimestep(STEP)
		.withPlugin(createRenderer3DPlugin({
			background: 0x1a1a2e,
			antialias: false,
			startLoop: false,
			cameraOptions: { fov: 60, near: 0.1, far: 700 },
		}))
		.withPlugin(createPhysics3DPlugin({ collisionSystemGroup: 'collision', layers }))
		.withPlugin(createCamera3DPlugin({
			enableOrbit: false, wheelMode: 'disabled',
			minDistance: 15, maxDistance: 400,
		}));

	// The physics plugin resolves the index once. A new world selects the actual
	// brute-force path without leaving a stale index in a disabled system group.
	if (indexed) {
		builder.withPlugin(createSpatialIndex3DPlugin({
			cellSize: CELL_SIZE, phases: ['fixedUpdate'], systemGroup: 'collision',
		}));
	}
	const ecs = builder.build();

	ecs.addSystem('bounce')
		.inPhase('fixedUpdate')
		.after(physics3DSystems.integrate)
		.before(physics3DSystems.collide, ...(indexed ? [spatialIndex3DSystems.rebuild.fixedUpdate] : []))
		.setProcessEach({
			with: ['localTransform3D', 'velocity3D'],
			mutates: ['localTransform3D', 'velocity3D'],
		}, ({ entity }) => {
			const { localTransform3D, velocity3D } = entity.components;
			const max = BOX_HALF - RADIUS;
			let hit = false;
			for (const axis of axes) {
				if (localTransform3D[axis] < -max) {
					localTransform3D[axis] = -max;
					velocity3D[axis] = Math.abs(velocity3D[axis]);
					hit = true;
				} else if (localTransform3D[axis] > max) {
					localTransform3D[axis] = max;
					velocity3D[axis] = -Math.abs(velocity3D[axis]);
					hit = true;
				}
			}
			return hit;
		});

	await ecs.initialize();
	const scene = ecs.getResource('scene');
	const camera = ecs.getResource('camera3DState');
	const canvas = ecs.getResource('threeRenderer').domElement;
	scene.add(new AmbientLight(0xffffff, 0.5));
	const sun = new DirectionalLight(0xffffff, 0.8);
	sun.position.set(30, 50, 20);
	scene.add(sun);
	const box = new BoxGeometry(BOX_HALF * 2, BOX_HALF * 2, BOX_HALF * 2);
	const lines = new LineSegments(new EdgesGeometry(box), new LineBasicMaterial({ color: 0x6c7086 }));
	scene.add(lines);
	const sphere = new SphereGeometry(RADIUS, 12, 8);
	const materials = COLORS.map(color => new MeshLambertMaterial({ color }));
	const ids: number[] = [];

	const controls = createSphereScene(options, {
		surface: canvas,
		profile: timings ? ecs : undefined,
		getCount: () => ids.length,
		setOrbit(azimuth, elevation, distance) { camera.setOrbit(azimuth, elevation, distance); },
		spawn(x, y, z, vx, vy, vz, colorIndex) {
			const material = materials[colorIndex];
			if (!material) throw new Error('Missing ball material');
			const mesh = new Mesh(sphere, material);
			mesh.frustumCulled = false;
			const entity = ecs.spawn({
				...createMeshComponents(mesh, { x, y, z }),
				...createRigidBody3D('dynamic', { mass: 1, restitution: RESTITUTION, drag: DRAG }),
				...createSphereCollider(RADIUS),
				...layers.ball(),
				velocity3D: { x: vx, y: vy, z: vz },
			});
			ids.push(entity.id);
		},
		clear() {
			for (const id of ids) ecs.removeEntity(id);
			ids.length = 0;
		},
		setCollisionEnabled(enabled) {
			if (enabled) ecs.enableSystemGroup('collision');
			else ecs.disableSystemGroup('collision');
		},
	});

	function animate() {
		controls.beforeStep();
		ecs.update(STEP);
		controls.frameRendered();
		animation = requestAnimationFrame(animate);
	}
	let animation = requestAnimationFrame(animate);

	return async function destroy() {
		cancelAnimationFrame(animation);
		controls.destroy();
		await ecs.dispose();
		sphere.dispose();
		materials.forEach(material => material.dispose());
		lines.geometry.dispose();
		lines.material.dispose();
		box.dispose();
	};
}
