import { definePlugin } from 'ecspresso';
import {
	BoxGeometry, DataTexture, Mesh, MeshStandardMaterial, OctahedronGeometry,
	type Group,
} from 'three';

// renderer3D already owns the 'group' disposer. Keep our assets separate.
export const viewOwnership = definePlugin('view-ownership')
	.withComponentTypes<{ viewAssets: DisposableStack }>()
	.install(world => {
		world.registerDispose('viewAssets', ({ value }) => value.dispose());
	});

// One geometry and texture per batch. The setup scope holds one reference
// while it builds the views. After that only mounted views hold references.
export function createParts(kind: 'cube' | 'gem') {
	using setup = new DisposableStack();
	const geometry = setup.adopt(
		kind === 'cube' ? new BoxGeometry(2, 2, 2) : new OctahedronGeometry(1.7),
		value => value.dispose(),
	);
	const pixels = new Uint8Array([
		255, 255, 255, 255, 174, 174, 174, 255,
		174, 174, 174, 255, 255, 255, 255, 255,
	]);
	const texture = setup.adopt(new DataTexture(pixels, 2, 2), value => value.dispose());
	texture.needsUpdate = true;
	const shared = setup.move();
	let references = 1;
	let closed = false;
	function release() {
		if (--references === 0) shared.dispose();
	}

	function mount(group: Group, color: number, assign: (assets: DisposableStack) => void) {
		if (closed) throw new Error('View setup has ended');
		const assets = new DisposableStack();
		try {
			references++;
			assets.defer(release);
			const material = assets.adopt(new MeshStandardMaterial({ map: texture, color }), value => value.dispose());
			const mesh = new Mesh(geometry, material);
			assets.defer(() => mesh.removeFromParent());
			group.add(mesh);
			assign(assets);
			return mesh;
		} catch (error) {
			try {
				assets.dispose();
			} catch (cleanupError) {
				throw new AggregateError([error, cleanupError], 'View setup and cleanup both failed');
			}
			throw error;
		}
	}

	return {
		mount,
		[Symbol.dispose]() {
			if (closed) return;
			closed = true;
			release();
		},
	};
}
