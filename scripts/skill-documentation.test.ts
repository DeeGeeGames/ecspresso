import { describe, expect, test } from 'bun:test';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';

const repositoryRoot = resolve(import.meta.dir, '..');
const skillSources = resolve(repositoryRoot, 'skills');
const skillMirror = resolve(repositoryRoot, 'plugins/ecspresso/skills');
const consumerSkill = resolve(skillSources, 'ecspresso');

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readText(path: string): Promise<string> {
	return Bun.file(path).text();
}

async function readJsonObject(path: string): Promise<Record<string, unknown>> {
	const value: unknown = JSON.parse(await readText(path));
	if (!isRecord(value)) {
		throw new Error(`${path} must contain a JSON object`);
	}

	return value;
}

async function getSkillFiles(directory: string): Promise<string[]> {
	const entries = await readdir(directory, { recursive: true, withFileTypes: true });
	return entries.filter(entry => !entry.isDirectory())
		.map(entry => relative(directory, resolve(entry.parentPath, entry.name)))
		.sort();
}

async function readLinks(path: string) {
	const anchors = new Set<string>();
	const links: string[] = [];
	Bun.markdown.render(await readText(path), {
		heading(text, { id }) {
			if (id) anchors.add(id);
			return text;
		},
		link(text, { href }) {
			if (!/^https?:\/\//.test(href)) links.push(href);
			return text;
		},
	}, { headings: { ids: true } });
	return { anchors, links };
}

function getCapturedValues(pattern: RegExp, text: string): ReadonlyArray<string> {
	return Array.from(text.matchAll(pattern))
		.map(match => match[1])
		.filter((value): value is string => value !== undefined);
}

describe('distributed ECSpresso skill documentation', () => {
	test('keeps runnable behavior examples aligned with the testing reference', async () => {
		const reference = await readText(resolve(consumerSkill, 'testing.md'));
		const snippets = getCapturedValues(/```typescript\n([\s\S]*?)```/g, reference);
		const fixtures = await Promise.all(['event-only', 'combat-boundary'].map(name =>
			readText(resolve(repositoryRoot, `scripts/skill-examples/${name}.test.ts`)),
		));

		expect(snippets).toEqual(fixtures);

		const authoring = await readText(resolve(consumerSkill, 'plugin-authoring.md'));
		const orderedPlugin = await readText(resolve(repositoryRoot, 'scripts/skill-examples/ordered-plugin.test.ts'));
		expect(authoring).toContain('```typescript\n' + orderedPlugin + '```');
	});

	test('catalogs exactly the plugin paths exported by the package', async () => {
		const manifest = await readJsonObject(resolve(repositoryRoot, 'package.json'));
		if (!isRecord(manifest['exports'])) {
			throw new Error('package.json must contain an exports object');
		}

		const catalog = await readText(resolve(consumerSkill, 'plugins.md'));
		const documentedPaths = getCapturedValues(
			/^\|[^|\n]+\|\s*`(ecspresso\/plugins\/[^`]+)`\s*\|/gm,
			catalog,
		);
		const exportedPaths = Object.keys(manifest['exports'])
			.filter(path => path.startsWith('./plugins/'))
			.map(path => `ecspresso${path.slice(1)}`)
			.sort();

		expect([...new Set(documentedPaths)].sort()).toEqual(exportedPaths);
	});

	test('keeps root and marketplace Codex plugin manifests aligned', async () => {
		const rootManifest = await readJsonObject(resolve(repositoryRoot, '.codex-plugin/plugin.json'));
		const marketplaceManifest = await readJsonObject(
			resolve(repositoryRoot, 'plugins/ecspresso/.codex-plugin/plugin.json'),
		);

		expect(marketplaceManifest).toEqual(rootManifest);
	});

	test('keeps the source and distributable skill copies byte-aligned', async () => {
		const sourceFiles = await getSkillFiles(skillSources);
		const mirrorFiles = await getSkillFiles(skillMirror);
		expect(mirrorFiles).toEqual(sourceFiles);

		for (const file of sourceFiles) {
			const source = await readFile(resolve(skillSources, file));
			const mirror = await readFile(resolve(skillMirror, file));
			expect(mirror.equals(source), file).toBe(true);
		}
	});

	test.each(['ecspresso', 'ecspresso-audit'])('%s is self-contained and all bundled links resolve', async skill => {
		const skillSourceDirectory = resolve(skillSources, skill);
		const files = (await getSkillFiles(skillSourceDirectory)).map(file => resolve(skillSourceDirectory, file));
		expect(files).toContain(resolve(skillSourceDirectory, 'SKILL.md'));
		const pages = new Map(await Promise.all(files.filter(file => file.endsWith('.md'))
			.map(async file => [file, await readLinks(file)] as const)));
		const reachable = new Set([resolve(skillSourceDirectory, 'SKILL.md')]);
		for (const file of reachable) {
			for (const href of pages.get(file)?.links ?? []) {
				const [name, anchor] = href.split('#');
				const target = name ? resolve(dirname(file), name) : file;
				expect(files, file + ' -> ' + href).toContain(target);
				if (anchor) expect(pages.get(target)?.anchors.has(anchor), href).toBe(true);
				reachable.add(target);
			}
		}
		expect(files.filter(file => !reachable.has(file))).toEqual([]);
	});
});
