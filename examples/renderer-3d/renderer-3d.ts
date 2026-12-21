import {
	Color, DirectionalLight, Fog, GridHelper, HemisphereLight,
	PerspectiveCamera, Scene, WebGLRenderer,
} from 'three';
import { createPresentation, step, type Pose } from './presentation';

function element(id: string) {
	const el = document.getElementById(id);
	if (!el) throw new Error(`Missing #${id}`);
	return el;
}

function button(id: string) {
	const el = element(id);
	if (!(el instanceof HTMLButtonElement)) throw new Error(`Expected a button for #${id}`);
	return el;
}

function poseAt(yaw: number): Pose {
	return { x: 4 * Math.sin(yaw), yaw };
}

async function start() {
	await using setup = new AsyncDisposableStack();
	const stage = element('stage');
	const renderer = setup.adopt(new WebGLRenderer(), value => value.dispose());
	renderer.setSize(stage.clientWidth, stage.clientHeight);
	stage.appendChild(renderer.domElement);
	setup.defer(() => renderer.domElement.remove());

	const scene = new Scene();
	scene.background = new Color(0x182333);
	scene.fog = new Fog(0x182333, 19, 38);
	const key = new DirectionalLight(0xfff1df, 3.5);
	key.position.set(4, 10, 6);
	const grid = setup.adopt(new GridHelper(24, 12, 0x738fba, 0x384e70), value => value.dispose());
	grid.position.y = -1.35;
	scene.add(key, new HemisphereLight(0xd8eeff, 0xa6b3d9, 2), grid);
	const camera = new PerspectiveCamera(35, stage.clientWidth / stage.clientHeight, 0.1, 100);
	camera.position.set(0, 8, 14);
	camera.lookAt(0, 0, 0);

	const demo = await createPresentation(renderer, scene, camera, poseAt(0), pose => poseAt(pose.yaw + step));
	setup.defer(demo.dispose);
	const { world, motion, draws } = demo;
	const pause = button('pause');
	const remove = button('remove');
	const replace = button('replace');
	pause.onclick = () => {
		demo.pause(!motion.paused);
		pause.textContent = motion.paused ? 'Resume' : 'Pause';
	};
	button('teleport').onclick = () => demo.teleport(poseAt(motion.current.yaw + Math.PI));
	replace.onclick = () => {
		demo.replaceA();
		replace.disabled = true;
	};
	remove.onclick = () => {
		demo.removeB();
		remove.disabled = true;
	};
	button('reset').onclick = () => {
		demo.reset();
		pause.textContent = 'Pause';
		remove.disabled = replace.disabled = false;
	};

	let last = performance.now();
	let sampleTime = last;
	let sampleFrame = 0;
	function frame(time: number) {
		world.update(Math.max(0, time - last) / 1000);
		last = time;
		if (time - sampleTime >= 500) {
			const fps = (draws.callbacks - sampleFrame) * 1000 / (time - sampleTime);
			element('rates').textContent = `${1 / step} Hz world  ·  ${fps.toFixed(0)} fps display`;
			sampleTime = time;
			sampleFrame = draws.callbacks;
		}
		element('samples').textContent = `${motion.previous.x.toFixed(2)} → ${motion.current.x.toFixed(2)}`;
		element('alpha').textContent = world.interpolationAlpha.toFixed(2);
		element('display').textContent = demo.pair.a.components.group.matrixWorld.elements[12].toFixed(2);
		element('callbacks').textContent = String(draws.callbacks);
		element('offscreen').textContent = String(draws.offscreen);
		element('final').textContent = String(draws.final);
		frameId = requestAnimationFrame(frame);
	}
	let frameId = requestAnimationFrame(frame);
	setup.defer(() => cancelAnimationFrame(frameId));
	const lifetime = setup.move();
	window.addEventListener('pagehide', event => {
		if (!event.persisted) void lifetime.disposeAsync();
	});
	window.addEventListener('pageshow', () => { last = sampleTime = performance.now(); sampleFrame = draws.callbacks; });
}

await start();
