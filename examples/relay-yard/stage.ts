import {
	BoxGeometry, Color, CylinderGeometry, DirectionalLight, Group, HemisphereLight, Mesh,
	MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, Scene, SphereGeometry, Vector3, WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { bays, type Cart } from './yard';
import type { receiver } from './schedule';

const paint = { A: 0xff733c, B: 0x28daca, C: 0xffcb46 };

export function createStage(container: HTMLElement, lifetime: AsyncDisposableStack) {
	const renderer = lifetime.adopt(new WebGLRenderer({ antialias: true, alpha: true }), value => {
		value.dispose();
		value.forceContextLoss();
	});
	renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
	container.append(renderer.domElement);
	lifetime.defer(() => renderer.domElement.remove());

	const scene = new Scene();
	const camera = new OrthographicCamera(-8, 8, 5, -5, 0.1, 80);
	camera.position.set(2, 13, 17);
	camera.lookAt(0, 0, 0);
	const resize = new ResizeObserver(() => {
		const { clientWidth: w, clientHeight: h } = container;
		const half = Math.max(4.2, 5.7 * h / w);
		camera.top = half;
		camera.bottom = -half;
		camera.right = half * w / h;
		camera.left = -camera.right;
		camera.updateProjectionMatrix();
		renderer.setSize(w, h);
	});
	resize.observe(container);
	lifetime.defer(() => resize.disconnect());
	const sun = new DirectionalLight(0xffefd6, 2.5);
	sun.position.set(-3, 7, 4);
	scene.add(sun, new HemisphereLight(0xf6ffff, 0x6981b0, 1.85));

	// The application owns a small palette and shared geometry for the whole scene.
	const release = <T extends { dispose(): void }>(value: T) => lifetime.adopt(value, resource => resource.dispose());
	const box = release(new BoxGeometry());
	const soft = release(new RoundedBoxGeometry(1, 1, 1, 2, 0.14));
	const drum = release(new CylinderGeometry(1, 1, 1, 64));
	const materials = new Map<number, MeshStandardMaterial>();
	function part(parent: Group | Scene, geometry: BoxGeometry | CylinderGeometry, color: number,
		x: number, y: number, z: number, w: number, h: number, d: number) {
		let material = materials.get(color);
		if (!material) {
			material = release(new MeshStandardMaterial({ color, roughness: 0.65 }));
			materials.set(color, material);
		}
		const mesh = new Mesh(geometry, material);
		mesh.position.set(x, y, z);
		mesh.scale.set(w, h, d);
		parent.add(mesh);
		return mesh;
	}

	const ink = 0x152437;
	const rim = 0x52667d;
	const ice = 0xc9e8e6;
	part(scene, drum, ink, 0, -0.64, 0, 4.94, 0.6, 4.94);
	part(scene, drum, rim, 0, -0.34, 0, 5.06, 0.16, 5.06);
	part(scene, drum, 0x26374c, 0, -0.21, 0, 5.06, 0.14, 5.06);
	part(scene, drum, ink, 0, -0.14, 0, 3.11, 0.08, 3.11);
	for (let i = 0; i < bays; i++) {
		const lane = new Group();
		lane.rotation.y = i * Math.PI * 2 / bays;
		scene.add(lane);
		part(lane, soft, i % 2 ? 0x53667c : 0x68798d, 0, -0.08, 4, 1.36, 0.16, 1.48);
		part(lane, box, 0x98bbcf, 0, 0.01, 4.61, 0.46, 0.025, 0.06);
		part(lane, soft, ink, 0, -0.38, 5, 0.82, 0.37, 0.26);
		part(lane, box, i % 4 ? rim : paint.B, 0, -0.36, 5.14, 0.49, 0.09, 0.04);
		part(lane, box, rim, 0, -0.08, 2.4, 0.06, 0.03, 1.2);
	}
	for (const [y, radius, height, color] of [
		[0.03, 1.68, 0.22, rim], [0.22, 1.36, 0.27, ink], [0.4, 1.18, 0.14, paint.B],
		[0.58, 1.22, 0.25, ice], [0.96, 0.81, 0.58, rim], [1.37, 0.65, 0.32, ink],
		[1.51, 0.66, 0.18, 0x64fff1], [1.7, 0.69, 0.23, ice], [1.86, 0.41, 0.12, rim],
	] as const) part(scene, drum, color, 0, y, 0, radius, height, radius);

	function cart(id: Cart) {
		const group = new Group();
		for (const side of [-1, 1]) {
			part(group, soft, ink, 0, -0.32, 0.44 * side, 1.15, 0.44, 0.25);
			part(group, box, rim, 0, -0.33, 0.57 * side, 0.68, 0.12, 0.02);
		}
		part(group, soft, paint[id], 0, 0, 0, 1.12, 0.65, 0.93);
		part(group, soft, ink, 0.31, 0.18, 0, 0.59, 0.33, 0.81);
		part(group, soft, ice, 0.59, 0.19, 0, 0.05, 0.12, 0.56);
		part(group, box, ink, -0.18, 0.35, 0, 0.1, 0.05, 0.72);
		part(group, soft, ice, -0.39, 0.41, 0, 0.16, 0.19, 0.31);
		return group;
	}

	const light = release(new MeshBasicMaterial({ color: new Color(0x85f5ff) }));
	const ray = new Mesh(box, light);
	const tip = new Mesh(release(new SphereGeometry(0.13)), light);
	scene.add(ray, tip);
	const origin = new Vector3();
	function showBeam(beam: ReturnType<typeof receiver>['beam']) {
		ray.visible = tip.visible = !!beam;
		if (!beam) return;
		origin.copy(beam.from);
		tip.position.copy(beam.to);
		ray.position.lerpVectors(origin, tip.position, 0.5);
		ray.scale.set(0.06, 0.06, origin.distanceTo(tip.position));
		ray.lookAt(tip.position);
		light.color.setHex(beam.cart ? 0x77ffee : 0x7da3ca);
	}
	return { renderer, scene, camera, cart, showBeam };
}
