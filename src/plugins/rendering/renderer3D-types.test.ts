import type { Camera, Scene, WebGLRenderer } from 'three';
import { createRenderer3DPlugin, type Renderer3DFrameContext } from 'ecspresso/plugins/rendering/renderer3D';

function verifyRenderFrameTypes(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
	createRenderer3DPlugin({
		renderer, scene, camera,
		renderFrame: ({ renderer, scene, camera, dt }) => {
			renderer.render(scene, camera);
			dt.toFixed(3);
			// @ts-expect-error The inline delta is numeric, so it has no string methods.
			dt.trim();
		},
	});

	const draw = function draw(frame: Renderer3DFrameContext): void {
		frame.renderer.render(frame.scene, frame.camera);
	};
	createRenderer3DPlugin({ renderFrame: draw });

	const drawWithStringDelta = function drawWithStringDelta(frame: { dt: string }): void {
		frame.dt.trim();
	};
	// @ts-expect-error Managed mode must also reject a callback that cannot accept seconds as a number.
	createRenderer3DPlugin({ renderFrame: drawWithStringDelta });
}

void verifyRenderFrameTypes;
