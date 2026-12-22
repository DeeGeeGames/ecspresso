import { cp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

const source = resolve(import.meta.dir, '../skills');
const mirror = resolve(import.meta.dir, '../plugins/ecspresso/skills');

// Check both sources before replacing either generated copy.
const skills = ['ecspresso', 'ecspresso-audit'];
for (const name of skills) {
	if (!await Bun.file(resolve(source, name, 'SKILL.md')).exists()) {
		throw new Error(`Missing skill source for ${name}`);
	}
}
for (const name of skills) {
	const destination = resolve(mirror, name);
	await rm(destination, { recursive: true, force: true });
	await cp(resolve(source, name), destination, { recursive: true });
}
