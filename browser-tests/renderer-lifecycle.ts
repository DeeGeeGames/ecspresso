import ECSpresso, { PluginInstallationError } from '../src/index';
import { createParts, viewOwnership } from '../examples/renderer-3d/ownership';
import { childOffset, createPresentation, step } from '../examples/renderer-3d/presentation';
import { Application, CanvasSource, Sprite, Texture } from 'pixi.js';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { createRenderer2DPlugin, createSpriteComponents } from '../src/plugins/rendering/renderer2D';
import {
	createRenderer3DPlugin,
	createGroupComponents,
	createMeshComponents,
	createObject3DComponents,
	type Renderer3DFrameContext,
} from '../src/plugins/rendering/renderer3D';

const requestFrame = window.requestAnimationFrame.bind(window);
const cancelFrame = window.cancelAnimationFrame.bind(window);
const pendingFrames = new Set<number>();
window.requestAnimationFrame = function request(callback) {
	const id = requestFrame(function frame(time) {
		pendingFrames.delete(id);
		callback(time);
	});
	pendingFrames.add(id);
	return id;
};
window.cancelAnimationFrame = function cancel(id) {
	pendingFrames.delete(id);
	cancelFrame(id);
};

function assert(condition: boolean, message: string): void {
	if (!condition) throw new Error(message);
}

async function pixiOwnership(managed: boolean): Promise<void> {
	const container = document.createElement('div');
	document.body.appendChild(container);
	const supplied = new Application();
	if (!managed) {
		await supplied.init({ width: 64, height: 64 });
		container.appendChild(supplied.canvas);
	}
	const plugin = managed
		? createRenderer2DPlugin({ container, width: 64, height: 64, startLoop: false })
		: createRenderer2DPlugin({ app: supplied, startLoop: true });
	const world = ECSpresso.create().withPlugin(plugin).build();
	await world.initialize();
	const app = world.getResource('pixiApp');
	const canvas = app.canvas;
	const baselineTickerCount = managed ? 0 : supplied.ticker.count - 1;
	const textureCanvas = document.createElement('canvas');
	textureCanvas.width = 4;
	textureCanvas.height = 4;
	const texture = new Texture({ source: new CanvasSource({ resource: textureCanvas }) });
	const sprite = new Sprite(texture);
	world.spawn(createSpriteComponents(sprite, { x: 0, y: 0 }));
	world.update(0);
	assert(sprite.parent !== null, 'Pixi sprite was not attached');
	await world.dispose();
	assert(!sprite.destroyed && !texture.destroyed, 'World destroyed caller-owned Pixi objects');
	assert(sprite.parent === null, 'World left a Pixi sprite attached');
	assert(canvas.isConnected === !managed, 'Incorrect Pixi canvas ownership');
	if (!managed) {
		assert(supplied.stage !== null, 'World destroyed supplied Pixi application');
		assert(supplied.ticker.count === baselineTickerCount, 'World retained its Pixi ticker callback');
		supplied.destroy({ removeView: true }, { children: false });
	}
	sprite.destroy();
	texture.destroy(true);
	container.remove();
}

async function threeOwnership(managed: boolean): Promise<void> {
	const baselineFrames = pendingFrames.size;
	const container = document.createElement('div');
	document.body.appendChild(container);
	const supplied = managed ? undefined : new WebGLRenderer();
	if (supplied) container.appendChild(supplied.domElement);
	const world = ECSpresso.create().withPlugin(supplied
		? createRenderer3DPlugin({ renderer: supplied, scene: new Scene(), camera: new PerspectiveCamera() })
		: createRenderer3DPlugin({ container, width: 64, height: 64 })).build();
	await world.initialize();
	const renderer = world.getResource('threeRenderer');
	const originalDispose = renderer.dispose.bind(renderer);
	const originalRender = renderer.render.bind(renderer);
	const calls = { renderer: 0, geometry: 0, material: 0, draw: 0 };
	renderer.dispose = function dispose() { calls.renderer++; originalDispose(); };
	renderer.render = function render(scene, camera) { calls.draw++; originalRender(scene, camera); };
	const geometry = new BoxGeometry();
	const material = new MeshBasicMaterial();
	geometry.addEventListener('dispose', () => { calls.geometry++; });
	material.addEventListener('dispose', () => { calls.material++; });
	const mesh = new Mesh(geometry, material);
	world.spawn(createMeshComponents(mesh, { x: 0, y: 0, z: -5 }));
	world.update(0);
	assert(calls.draw === 1, 'Three renderer did not perform one default draw');
	assert(mesh.parent !== null, 'Three mesh was not attached');
	await world.dispose();
	assert(calls.renderer === Number(managed), 'Incorrect Three renderer ownership');
	assert(calls.geometry === 0 && calls.material === 0, 'World destroyed caller-owned Three assets');
	assert(mesh.parent === null, 'World left a Three mesh attached');
	assert(renderer.domElement.isConnected === !managed, 'Incorrect Three canvas ownership');
	assert(pendingFrames.size === baselineFrames, 'World retained its Three animation frame');
	if (!managed) renderer.dispose();
	geometry.dispose();
	material.dispose();
	container.remove();
}

async function threeFrameDispatch(managed: boolean): Promise<void> {
	const container = document.createElement('div');
	document.body.appendChild(container);
	const supplied = managed ? undefined : new WebGLRenderer();
	if (supplied) container.appendChild(supplied.domElement);
	const object = new Object3D();
	const frames: Array<Renderer3DFrameContext & { parent: Object3D | null; x: number }> = [];
	const plugin = createRenderer3DPlugin({
		...(supplied
			? { renderer: supplied, scene: new Scene(), camera: new PerspectiveCamera() }
			: { container, width: 64, height: 64 }),
		startLoop: false,
		renderSyncPriority: -1,
		renderFrame: (frame) => {
			frames.push({ ...frame, parent: object.parent, x: object.matrixWorld.elements[12] });
		},
	});
	const world = ECSpresso.create().withPlugin(plugin).build();
	try {
		await world.initialize();
		const renderer = world.getResource('threeRenderer');
		const scene = world.getResource('scene');
		const camera = world.getResource('camera');
		let defaultDraws = 0;
		renderer.render = function render() { defaultDraws++; };

		const entity = world.spawn(createObject3DComponents(object, { x: 3 }));
		world.update(0.05);
		world.mutateComponent(entity.id, 'localTransform3D', (transform) => { transform.x = 8; });
		world.update(0.008);
		world.disableSystemGroup('renderer3d');
		world.update(0.016);

		const [first, second] = frames;
		assert(frames.length === 2, 'Expected one callback per enabled render phase');
		assert(defaultDraws === 0, 'Three issued a default draw alongside the frame callback');
		assert(frames.every(frame => frame.renderer === renderer && frame.scene === scene && frame.camera === camera),
			'Frame callback did not receive the active Three objects');
		assert(first?.dt === 0.05 && second?.dt === 0.008, 'Frame callback did not receive update deltas in seconds');
		assert(first?.parent === scene && first.x === 3 && second?.x === 8,
			'Frame callback ran before scene attachment or transform synchronization');
	} finally {
		await world.dispose();
		supplied?.dispose();
		container.remove();
	}
}

async function stationaryReplacement(managed: boolean): Promise<void> {
	const draws: string[] = [];
	const renderer = managed ? undefined : new WebGLRenderer();
	const plugin = createRenderer3DPlugin({
		...(renderer
			? { renderer, scene: new Scene(), camera: new PerspectiveCamera() }
			: { width: 64, height: 64 }),
		startLoop: false,
		renderFrame({ scene }) {
			draws.push(scene.children.map(obj => `${obj.name}@${obj.matrixWorld.elements[12]}`).join(','));
		},
	});
	const world = ECSpresso.create().withPlugin(plugin).build();
	try {
		await world.initialize();
		const original = new Group();
		original.name = 'original';
		const entity = world.spawn(createGroupComponents(original, { x: 5 }));
		world.update(0);
		const replacement = new Group();
		replacement.name = 'replacement';
		world.addComponent(entity.id, 'group', replacement);
		world.update(0);
		world.removeComponent(entity.id, 'group');
		const restored = new Group();
		restored.name = 'restored';
		world.addComponent(entity.id, 'group', restored);
		world.update(0);

		assert(draws.join('|') === 'original@5|replacement@5|restored@5',
			`Stale stationary group on first draw: ${draws.join('|')}`);

		world.removeEntity(entity.id);
		await world.uninstallPlugin(plugin.id);
		world.installPlugin(plugin);
		if (managed) await world.initializeResources();
		draws.length = 0;
		const fresh = new Group();
		fresh.name = 'fresh';
		world.spawn(createGroupComponents(fresh, { x: 5 }));
		world.update(0); // Runs before the late scene initializer resumes.
		await new Promise(resolve => requestFrame(resolve));
		world.update(0);
		world.update(0);
		assert(draws.length >= 2 && draws.every(draw => draw === 'fresh@5'),
			'Stale stationary group after renderer reinstall: ' + draws.join('|'));
	} finally {
		await world.dispose();
		renderer?.dispose();
	}
}

async function ownedViews(): Promise<void> {
	const renderer = new WebGLRenderer();
	const scene = new Scene();
	const camera = new PerspectiveCamera(60, 2);
	camera.position.z = 15;
	const draw = renderer.render.bind(renderer);
	let calls = 0;
	renderer.render = function render(scene, camera) { calls++; draw(scene, camera); };

	try {
		for (let run = 0; run < 2; run++) {
			const world = ECSpresso.create()
				.withPlugin(createRenderer3DPlugin({ renderer, scene, camera, startLoop: false }))
				.withPlugin(viewOwnership)
				.build();
			const disposed: string[] = [];
			try {
				await world.initialize();
				await world.uninstallPlugin(viewOwnership.id);
				const broken: typeof viewOwnership = {
					...viewOwnership,
					install(ecs, cleanup) {
						viewOwnership.install(ecs, cleanup);
						throw new Error('Interrupted after registration');
					},
				};
				try {
					world.installPlugin(broken);
					throw new Error('Expected installation failure');
				} catch (error) {
					if (!(error instanceof PluginInstallationError)) throw error;
					await error.rollback;
				}
				world.installPlugin(viewOwnership);

				const groupA = new Group();
				const groupB = new Group();
				const a = world.spawn(createGroupComponents(groupA, { x: 5 }));
				const b = world.spawn(createGroupComponents(groupB, { x: -5 }));
				const bindA = (value: DisposableStack) => world.addComponent(a.id, 'viewAssets', value);
				let bDraws = 0;
				{
					using parts = createParts('cube');
					const first = parts.mount(groupA, 0x47dcca, bindA);
					const second = parts.mount(groupB, 0xffae52, value => world.addComponent(b.id, 'viewAssets', value));
					assert(first.material !== second.material && first.geometry === second.geometry
						&& first.material.map === second.material.map, 'Wrong shared view assets');
					first.material.addEventListener('dispose', () => disposed.push('A'));
					second.material.addEventListener('dispose', () => disposed.push('B'));
					second.geometry.addEventListener('dispose', () => disposed.push('box'));
					second.material.map?.addEventListener('dispose', () => disposed.push('texture'));
					second.onBeforeRender = () => { bDraws++; };
				}
				world.update(0);
				let gemX = 0;
				{
					using parts = createParts('gem');
					const gem = parts.mount(groupA, 0xd946ef, bindA);
					gem.material.addEventListener('dispose', () => disposed.push('gem'));
					gem.geometry.addEventListener('dispose', () => disposed.push('octahedron'));
					gem.material.map?.addEventListener('dispose', () => disposed.push('new texture'));
					gem.onBeforeRender = () => { gemX = gem.matrixWorld.elements[12]; };
				}
				world.update(0);
				assert(gemX === 5 && groupA.children.length === 1 && bDraws === 2, 'Stale or missing view after replacement');
				assert(disposed.join() === 'A', 'Replacement released shared assets too early');
				world.removeEntity(b.id);
				assert(disposed.join() === 'A,B,texture,box', 'Last shared user failed to release assets once');
			} finally {
				await world.dispose();
			}
			assert(disposed.join() === 'A,B,texture,box,gem,new texture,octahedron', 'Replacement assets leaked or released twice');
			const before = calls;
			renderer.render(scene, camera);
			assert(calls === before + 1 && scene.children.length === 0, 'Caller could not reuse the supplied renderer and scene');
		}
	} finally {
		renderer.dispose();
	}
}

function failedViewSetup(): void {
	const group = new Group();
	const released: string[] = [];
	let partial: DisposableStack | undefined;
	const setupFailure = new Error('Setup failed');
	const releaseFailure = new Error('Release failed');
	try {
		using parts = createParts('cube');
		parts.mount(group, 0xffffff, assets => {
			partial = assets;
			const mesh = group.children[0];
			if (!(mesh instanceof Mesh) || !(mesh.material instanceof MeshStandardMaterial)) {
				throw new Error('Missing partial view');
			}
			mesh.material.addEventListener('dispose', () => released.push('material'));
			mesh.material.map?.addEventListener('dispose', () => released.push('texture'));
			mesh.geometry.addEventListener('dispose', () => released.push('geometry'));
			assets.defer(() => { throw releaseFailure; });
			throw setupFailure;
		});
		throw new Error('Expected setup failure');
	} catch (error) {
		if (!(error instanceof AggregateError) || error.errors[0] !== setupFailure || error.errors[1] !== releaseFailure) throw error;
	}
	partial?.dispose();
	assert(group.children.length === 0 && released.join() === 'material,texture,geometry',
		'Failed setup must release acquired assets once despite a throwing cleanup');
}

async function interpolatedFrames(): Promise<void> {
	const baseline = pendingFrames.size;
	const renderer = new WebGLRenderer();
	const scene = new Scene();
	const camera = new PerspectiveCamera(60, 2);
	camera.position.z = 100;
	const rad = Math.PI / 180;
	const initial = { x: 0, yaw: 350 * rad };
	try {
		const demo = await createPresentation(renderer, scene, camera, initial, pose => ({
			x: pose.x + 10, yaw: (pose.yaw + 20 * rad) % (Math.PI * 2),
		}));
		const { world, motion, draws } = demo;
		const original = renderer.render.bind(renderer);
		let frames = 0;
		let offscreen = 0;
		let final = 0;
		let parentX = 0;
		let childX = 0;
		let childZ = 0;
		renderer.render = function render(object, camera) {
			if (object === scene) {
				assert(renderer.getRenderTarget() !== null, 'Extra default Three draw');
				const { a, b } = demo.pair;
				parentX = a.components.group.matrixWorld.elements[12];
				childX = b.components.group.matrixWorld.elements[12];
				childZ = b.components.group.matrixWorld.elements[14];
				offscreen++;
			} else {
				assert(renderer.getRenderTarget() === null, 'Missing canvas output');
				final++;
			}
			original(object, camera);
		};

		function frame(dt: number, expectedX: number, degrees: number) {
			world.update(dt);
			frames++;
			assert(Math.abs(parentX - expectedX) < 1e-6
				&& Math.abs(childX - (expectedX + childOffset * Math.cos(degrees * rad))) < 1e-6
				&& Math.abs(childZ + childOffset * Math.sin(degrees * rad)) < 1e-6,
				`Stale interpolated matrices on draw ${frames}: ${parentX}, ${childX}, ${childZ}`);
		}

		try {
			frame(0, 0, 350);
			frame(1.5 * step, 5, 0);
			const current = motion.current;
			frame(0.25 * step, 7.5, 5);
			assert(motion.previous === initial && motion.current === current && current.x === 10
				&& Math.abs(current.yaw - 10 * rad) < 1e-6, 'Display interpolation changed a simulation sample');
			frame(3 * step, 37.5, 65);
			assert(motion.previous.x === 30 && motion.current.x === 40, 'Lost the last catch-up pair');
			demo.pause(true);
			demo.replaceA();
			frame(2.5 * step, 37.5, 65);
			demo.pause(false);
			frame(0, 40, 70);
			demo.teleport({ x: 12, yaw: 90 * rad });
			frame(0, 12, 90);
			const old = demo.pair;
			demo.reset();
			frame(0, 0, 350);
			assert(old.a.components.group.parent === null && old.b.components.group.parent === null,
				'Reset retained a view from the previous scene');
			assert(draws.callbacks === frames && draws.offscreen === frames && draws.final === frames
				&& offscreen === frames && final === frames, 'Expected one callback, one scene pass and one output per update');
			assert(pendingFrames.size === baseline, 'Application-owned loop scheduled a second animation frame');
		} finally {
			await demo.dispose();
		}
		assert(pendingFrames.size === baseline && scene.children.length === 0, 'Animation or views survived teardown');
	} finally {
		renderer.dispose();
	}
}

async function pixiInstallationIsolation(): Promise<void> {
	const container = document.createElement('div');
	document.body.appendChild(container);
	const plugin = createRenderer2DPlugin({ container, width: 64, height: 64, startLoop: false, renderLayers: ['actors'] });
	const a = ECSpresso.create().withPlugin(plugin).build();
	const b = ECSpresso.create().withPlugin(plugin).build();
	await a.initialize();
	await b.initialize();
	const spriteA = new Sprite();
	const spriteB = new Sprite();
	a.spawn({ ...createSpriteComponents(spriteA), renderLayer: 'actors' });
	b.spawn({ ...createSpriteComponents(spriteB), renderLayer: 'actors' });
	a.update(0);
	b.update(0);
	assert(spriteA.parent?.parent === a.getResource('rootContainer'), 'World A lost its Pixi layer');
	assert(spriteB.parent?.parent === b.getResource('rootContainer'), 'World B reused world A Pixi layer');
	await a.dispose();
	b.update(0);
	assert(spriteB.parent?.parent === b.getResource('rootContainer'), 'World A disposal removed world B Pixi layer');
	await b.dispose();
	assert(spriteB.parent === null, 'World B retained its Pixi sprite after disposal');
	spriteA.destroy();
	spriteB.destroy();
	container.remove();
}

async function threeInstallationIsolation(): Promise<void> {
	const container = document.createElement('div');
	document.body.appendChild(container);
	const plugin = createRenderer3DPlugin({ container, width: 64, height: 64, startLoop: false });
	const a = ECSpresso.create().withPlugin(plugin).build();
	const b = ECSpresso.create().withPlugin(plugin).build();
	await a.initialize();
	await b.initialize();
	const geometry = new BoxGeometry();
	const material = new MeshBasicMaterial();
	const meshA = new Mesh(geometry, material);
	const meshB = new Mesh(geometry, material);
	a.spawn(createMeshComponents(meshA, { x: 1, y: 0, z: -5 }));
	b.spawn(createMeshComponents(meshB, { x: 2, y: 0, z: -5 }));
	a.update(0);
	b.update(0);
	assert(meshA.parent === a.getResource('scene'), 'World A lost its Three mesh');
	assert(meshB.parent === b.getResource('scene'), 'World B reused world A Three scene');
	await a.dispose();
	b.update(0);
	assert(meshB.parent === b.getResource('scene'), 'World A disposal removed world B Three mesh');
	await b.dispose();
	assert(meshB.parent === null, 'World B retained its Three mesh after disposal');
	geometry.dispose();
	material.dispose();
	container.remove();
}

try {
	await pixiOwnership(true);
	await pixiOwnership(false);
	await threeOwnership(true);
	await threeOwnership(false);
	await threeFrameDispatch(true);
	await threeFrameDispatch(false);
	await stationaryReplacement(true);
	await stationaryReplacement(false);
	await ownedViews();
	failedViewSetup();
	await interpolatedFrames();
	await pixiInstallationIsolation();
	await threeInstallationIsolation();
	document.body.dataset['status'] = 'passed';
	document.body.textContent = 'PASS: Pixi/Three ownership, view replacement and rollback, interpolation and pass counts, and installation isolation';
} catch (error) {
	document.body.dataset['status'] = 'failed';
	document.body.textContent = String(error);
	throw error;
} finally {
	window.requestAnimationFrame = requestFrame;
	window.cancelAnimationFrame = cancelFrame;
}
