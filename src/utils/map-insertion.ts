// A lookup returning undefined is only a miss if the key is absent too.
function isStored<K, V>(map: ReadonlyMap<K, V>, key: K, value: V | undefined): value is V {
	return value !== undefined || map.has(key);
}

export function getOrInsert<K, V>(map: Map<K, V>, key: K, value: V): V {
	const current = map.get(key);
	if (isStored(map, key, current)) return current;
	map.set(key, value);
	return value;
}

export function getOrInsertComputed<K, V>(map: Map<K, V>, key: K, create: (key: K) => V): V {
	const current = map.get(key);
	if (isStored(map, key, current)) return current;
	const value = create(key);
	map.set(key, value);
	return value;
}
