import { Glob } from 'bun';
import browserslist from 'browserslist';

const pluginEntryPoints = Array.from(
	new Glob('src/plugins/**/*.ts').scanSync('.')
).filter((f) => !f.includes('.test.'));

const bindingEntryPoints = Array.from(
	new Glob('src/bindings/**/*.ts').scanSync('.')
).filter((f) => !f.includes('.test.'));

const result = await Bun.build({
	entrypoints: ['src/index.ts', ...pluginEntryPoints, ...bindingEntryPoints],
	outdir: 'dist',
	root: 'src',
	target: 'browser',
	sourcemap: 'linked',
	minify: true,
	external: ['pixi.js', 'howler', 'three', 'react', 'react-dom', 'ecspresso'],
});

if (!result.success) {
	console.error('Build failed:');
	result.logs.forEach((log) => console.error(log));
	process.exit(1);
}

// ES-Check cannot always infer Map receivers in minified code, e.g. during plugin rollback.
if (browserslist('browserslist config and Chrome < 145').length) {
	for (const output of result.outputs) {
		if (!output.path.endsWith('.js')) continue;
		const method = (await output.text()).match(/\bgetOrInsert(?:Computed)?\b/);
		if (method) throw new Error(`${output.path} uses ${method[0]}, which requires Chrome 145`);
	}
}

function formatSize(bytes: number): string {
	return bytes >= 1024
		? `${(bytes / 1024).toFixed(2)} KB`
		: `${bytes} B`;
}

const artifacts = result.outputs
	.map((o) => ({
		path: o.path.replace(`${process.cwd()}/dist/`, ''),
		size: formatSize(o.size),
		kind: o.kind,
	}))
	.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'entry-point' ? -1 : 1));

const maxPath = Math.max(...artifacts.map((a) => a.path.length));
const maxSize = Math.max(...artifacts.map((a) => a.size.length));

console.log(`\nBundled ${result.outputs.length} artifacts\n`);
artifacts.forEach((a) => {
	const label = a.kind === 'entry-point' ? '(entry point)' : `(${a.kind})`;
	console.log(`  ${a.path.padEnd(maxPath + 2)}${a.size.padStart(maxSize)}  ${label}`);
});
