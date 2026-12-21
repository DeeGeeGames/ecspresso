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
import { mulberry32 } from '../../bench/bench-utils';
import { COLORS, STEP, createBenchmarkControls, type StartOptions } from '../stress-test/shared';
import { startBenchmarks } from '../stress-test/toolbar';

const BOX_HALF = 120;
const BALL_RADIUS = 0.4;
const SPAWN_RATE = 3;
const SPAWN_HEIGHT = BOX_HALF - BALL_RADIUS - 0.5;
const SPAWN_JITTER = BOX_HALF * 0.6;
const SEED = 0xc0ffee;
const axes = ['x', 'y', 'z'] as const;
const orbit = { azimuth: 0.6, elevation: 0.4, distance: 140 };
const labels = { indexed: 'Spatial index', brute: 'Brute force' };

await startBenchmarks(['indexed', 'brute'], labels, start3D);

async function start3D(mode: keyof typeof labels, options: StartOptions) {
	const indexed = mode === 'indexed';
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
			target: { x: 0, y: 0, z: 0 }, ...orbit,
			minDistance: 15, maxDistance: 400,
		}));

	// The physics plugin resolves the index once. A new world selects the actual
	// brute-force path without leaving a stale index in a disabled system group.
	if (indexed) {
		builder.withPlugin(createSpatialIndex3DPlugin({
			cellSize: 4, phases: ['fixedUpdate'], systemGroup: 'collision',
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
			const max = BOX_HALF - BALL_RADIUS;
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
	const sphere = new SphereGeometry(BALL_RADIUS, 12, 8);
	const materials = COLORS.map(color => new MeshLambertMaterial({ color }));
	const ids: number[] = [];
	let rng = mulberry32(SEED);

	function spawnBall(x: number, y: number, z: number) {
		const material = materials[Math.floor(rng() * materials.length)];
		if (!material) throw new Error('Missing ball material');
		const entity = ecs.spawn({
			...createMeshComponents(new Mesh(sphere, material), { x, y, z }),
			...createRigidBody3D('dynamic', { mass: 1, restitution: 0.85, drag: 0.005 }),
			...createSphereCollider(BALL_RADIUS),
			...layers.ball(),
			velocity3D: { x: (rng() - 0.5) * 30, y: (rng() - 0.5) * 10, z: (rng() - 0.5) * 30 },
		});
		ids.push(entity.id);
	}

	function scatter() { return (rng() - 0.5) * SPAWN_JITTER * 2; }
	const controls = createBenchmarkControls(options, {
		label: `3D · ${labels[mode]}`,
		profile: timings ? ecs : undefined,
		getCount: () => ids.length,
		reset(count) {
			for (const id of ids) ecs.removeEntity(id);
			ids.length = 0;
			rng = mulberry32(SEED);
			camera.setOrbit(orbit.azimuth, orbit.elevation, orbit.distance);
			for (let i = 0; i < count; i++) spawnBall(scatter(), rng() * (BOX_HALF - BALL_RADIUS), scatter());
		},
		setCollisionEnabled(enabled) {
			if (enabled) ecs.enableSystemGroup('collision');
			else ecs.disableSystemGroup('collision');
		},
	});

	// Drag still orbits the camera and adds balls near the top of the volume.
	let down = false;
	canvas.addEventListener('pointerdown', () => { down = true; });
	canvas.addEventListener('pointerup', () => { down = false; });
	canvas.addEventListener('pointerleave', () => { down = false; });
	canvas.addEventListener('pointercancel', () => { down = false; });
	canvas.addEventListener('wheel', controls.invalidateSample);
	function animate() {
		if (down) {
			for (let i = 0; i < SPAWN_RATE; i++) spawnBall(scatter(), SPAWN_HEIGHT, scatter());
			options.onCountChange(ids.length);
			controls.invalidateSample();
		}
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
