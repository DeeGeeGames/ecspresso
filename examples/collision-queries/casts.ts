import ECSpresso from 'ecspresso';
import { createTransform, createTransformPlugin } from 'ecspresso/plugins/spatial/transform';
import { createSpatialIndexPlugin } from 'ecspresso/plugins/spatial/spatial-index';
import {
	createCollisionPlugin, createColliderQuery, defineCollisionLayers, overlapsBeam,
} from 'ecspresso/plugins/physics/collision';

const layers = defineCollisionLayers({ wall: [], enemy: [] });
const world = ECSpresso.create()
	.withPlugin(createTransformPlugin())
	.withPlugin(createSpatialIndexPlugin({ cellSize: 2 }))
	.withPlugin(createCollisionPlugin({ layers }))
	.build();
await world.initialize();
try {
	const shape = { width: 1, height: 1 };
	const from = { x: 0, y: 0 };
	world.spawn({ ...createTransform(5, 0), ...layers.enemy(), aabbCollider: shape });
	world.update(0);
	const query = createColliderQuery(world);
	const [first] = query({ from, to: { x: 10, y: 0 }, shape, layers: ['enemy'] });
	console.log('Entry fraction and contact point', first?.fraction, first?.point);
	const end = { x: 10, y: 10 };
	for (const position of [{ x: 5, y: 5 }, { x: 8, y: 2 }]) {
		console.log('Diagonal beam at', position, overlapsBeam(from, end, 1, { position, shape }));
	}
} finally {
	await world.dispose();
}
