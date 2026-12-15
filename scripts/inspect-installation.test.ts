import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const inspector = resolve(import.meta.dir, '../plugins/ecspresso/skills/ecspresso/scripts/inspect-installation.ts');

test('inspector distinguishes missing and stale installs without loading package code', async () => {
	const cwd = await mkdtemp(join(tmpdir(), 'ecspresso-inspect-'));
	try {
		await writeFile(join(cwd, 'package.json'), '{"dependencies":{"ecspresso":"0.25.0"}}');
		await writeFile(join(cwd, 'bun.lock'), '{"packages":{"ecspresso":["ecspresso@0.25.0"],},}');
		const missing = Bun.spawnSync([process.execPath, inspector], { cwd });
		expect(missing.exitCode).toBe(1);
		expect(missing.stderr.toString()).toContain('No installed ecspresso');

		const root = join(cwd, 'node_modules/ecspresso');
		await mkdir(join(root, 'dist'), { recursive: true });
		await writeFile(join(root, 'package.json'), JSON.stringify({
			name: 'ecspresso',
			version: '0.24.1',
			exports: {
				'.': './dist/index.js',
				'./plugins/rendering/renderer3D': { types: './dist/renderer3D.d.ts' },
			},
		}));
		await writeFile(join(root, 'dist/index.js'), 'throw new Error("unexpected import")');
		await writeFile(join(root, 'dist/renderer3D.d.ts'), 'export declare function draw(): void;');
		const result = Bun.spawnSync([process.execPath, inspector, '--plugin', 'renderer3D', '--symbol', 'draw'], { cwd });
		expect(result.exitCode).toBe(0);
		const output = result.stdout.toString();
		expect(output).toMatch(/Installed\s+0\.24\.1/);
		expect(output).toContain('differs from the lockfile');
		expect(output).toContain('ecspresso/plugins/rendering/renderer3D');
		expect(output).toContain('renderer3D.d.ts:1');
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});
