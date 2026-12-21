import { $ } from 'bun';
import { join } from 'path';

const dir = import.meta.dir;
const target = join(dir, 'target/wasm32-unknown-unknown/release/bevy_stress_test.wasm');
const pkg = join(dir, 'pkg');

async function build(name: string, flags: string[]) {
	await $`cargo build --locked --target wasm32-unknown-unknown --release ${flags}`.cwd(dir);
	await $`wasm-bindgen --target web --out-dir ${pkg} --out-name ${name} --no-typescript ${target}`;
	const wasm = Bun.file(join(pkg, `${name}_bg.wasm`));
	console.log(`${name}: ${(wasm.size / 1024 / 1024).toFixed(1)} MB → ${pkg}`);
}

// Keep the 3D renderer, pipelines and shader assets out of the sprite benchmark.
await build('bevy_stress_test', []);
await build('bevy_stress_test_3d', ['--no-default-features', '--features', 'three-d']);
