import { expect, test } from 'bun:test';
import { getOrInsert, getOrInsertComputed } from './map-insertion';

test('a stored undefined is preserved and prevents repeated initialization', () => {
	const map = new Map<string, number | undefined>();
	const created: string[] = [];
	function create(key: string) {
		created.push(key);
		return undefined;
	}

	getOrInsertComputed(map, 'key', create);
	expect(getOrInsertComputed(map, 'key', create)).toBeUndefined();
	expect(getOrInsert(map, 'key', 1)).toBeUndefined();
	expect(created).toEqual(['key']);
	expect(map.has('key')).toBe(true);
	expect(map.get('key')).toBeUndefined();
});
