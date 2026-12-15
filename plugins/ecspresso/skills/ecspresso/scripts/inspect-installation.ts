import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readManifest(path: string): Record<string, unknown> {
	const value: unknown = Bun.JSONC.parse(readFileSync(path, 'utf8'));
	if (!isObject(value)) throw new Error(`${path} must contain an object`);
	return value;
}

function field(value: unknown, key: string): string | undefined {
	if (!isObject(value)) return;
	const result = value[key];
	return typeof result === 'string' ? result : undefined;
}

function skillVersion(): string | undefined {
	for (const directory of ['.codex-plugin', '.claude-plugin']) {
		const path = resolve(import.meta.dir, '../../..', directory, 'plugin.json');
		if (!existsSync(path)) continue;
		const plugin = readManifest(path);
		if (plugin['name'] === 'ecspresso') return field(plugin, 'version');
	}
}

function lockedVersion(path: string): string | undefined {
	const lock = readManifest(path);
	const packages = lock['packages'];
	if (path === 'bun.lock') {
		const entry: unknown = isObject(packages) ? packages['ecspresso'] : undefined;
		const id: unknown = Array.isArray(entry) ? entry[0] : undefined;
		if (typeof id === 'string') return /^ecspresso@(\d+\.\d+\.\d+.*)$/.exec(id)?.[1];
		return;
	}
	if (isObject(packages)) return field(packages['node_modules/ecspresso'], 'version');
	const dependencies = lock['dependencies'];
	if (isObject(dependencies)) return field(dependencies['ecspresso'], 'version');
}

function reportPlugin(manifest: Record<string, unknown>, root: string, name: string): void {
	const paths = manifest['exports'];
	if (!isObject(paths)) throw new Error('Package has no export map');
	const matches = Object.keys(paths).filter(path => path.startsWith('./plugins/')
		&& (basename(path) === name || 'ecspresso' + path.slice(1) === name));
	if (!matches.length) console.log(`No matching plugin export for ${name}`);
	for (const path of matches) {
		const types = field(paths[path], 'types');
		console.log('Export      ecspresso' + path.slice(1));
		console.log('Types      ', types ? join(root, types) : 'unknown');
	}
}

function reportSymbol(root: string, symbol: string): void {
	if (!/^[A-Za-z_$][\w$]*$/.test(symbol)) throw new Error('Expected an identifier for --symbol');
	console.log('Declaration text matches (may include internal names and comments)');
	const pattern = new RegExp(`(?<![\\w$])${symbol.replaceAll('$', '\\$')}(?![\\w$])`);
	let count = 0;
	for (const path of new Bun.Glob('dist/**/*.d.ts').scanSync({ cwd: root })) {
		const lines = readFileSync(join(root, path), 'utf8').split('\n');
		for (const [index, line] of lines.entries()) {
			if (!pattern.test(line)) continue;
			if (++count > 10) return console.log('Showing first 10 matches');
			console.log(`${path}:${index + 1} ${line.trim().slice(0, 160)}`);
		}
	}
	if (!count) console.log(`No matches for ${symbol} under dist/`);
}

// Bun's resolver can fall back to auto-installation or its global cache.
// Only inspect an actual node_modules installation, including hoisted packages.
function installationRoot(): string {
	let directory = process.cwd();
	while (true) {
		const root = join(directory, 'node_modules', 'ecspresso');
		if (existsSync(join(root, 'package.json'))) return root;
		const parent = dirname(directory);
		if (directory === parent) throw new Error('No installed ecspresso package found in node_modules');
		directory = parent;
	}
}

function inspect(): void {
	const { values } = parseArgs({
		options: { plugin: { type: 'string' }, symbol: { type: 'string' }, help: { type: 'boolean' } },
	});
	if (values.help) {
		console.log('From the application root: bun inspect-installation.ts [--plugin renderer3D] [--symbol mutateComponent]');
		return;
	}
	const app = readManifest('package.json');
	const declared = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
		.map(key => field(app[key], 'ecspresso')).find(Boolean);
	const skill = skillVersion();
	console.log('Declared   ', declared ?? 'not declared');
	console.log('Skill      ', skill ?? 'unknown');
	const locks = ['bun.lock', 'package-lock.json'].filter(path => existsSync(path));
	const versions = locks.map(lockedVersion);
	if (!locks.length) console.log('Locked      unknown (no local bun.lock or package-lock.json)');
	locks.forEach((path, index) => console.log('Locked     ', versions[index] ?? 'unknown', `(${path})`));

	const root = installationRoot();
	const manifest = readManifest(join(root, 'package.json'));
	const installed = field(manifest, 'version');
	if (manifest['name'] !== 'ecspresso' || !installed) throw new Error(`Unrecognized package at ${root}`);
	console.log('Installed  ', installed);
	if (versions.some(version => version && version !== installed)) {
		console.log('WARNING: Installed ECSpresso differs from the lockfile.');
	}
	if (skill && installed !== skill) console.log('Skill differs from installation. Check installed declarations.');
	console.log('Package    ', root);
	const types = field(manifest, 'types');
	console.log('Types      ', types ? join(root, types) : 'unknown');
	const changelog = join(root, 'CHANGELOG.md');
	console.log('Changelog  ', existsSync(changelog) ? changelog : 'unavailable');
	if (values.plugin) reportPlugin(manifest, root, values.plugin);
	if (values.symbol) reportSymbol(root, values.symbol);
}

try {
	inspect();
} catch (error) {
	console.error('ECSpresso inspection failed:', error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
