import { cp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

const source = resolve(import.meta.dir, '../skills/ecspresso');
const mirror = resolve(import.meta.dir, '../plugins/ecspresso/skills/ecspresso');

// Check the source before replacing the generated distribution, including stale files.
if (!await Bun.file(resolve(source, 'SKILL.md')).exists()) {
	throw new Error('Missing ECSpresso skill source');
}
await rm(mirror, { recursive: true, force: true });
await cp(source, mirror, { recursive: true });
