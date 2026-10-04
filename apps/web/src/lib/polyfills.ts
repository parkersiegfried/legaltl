/**
 * pdf.js 6 calls `Map.prototype.getOrInsertComputed` (the ES2026 "upsert" methods), which browsers
 * released before 2026 lack. Define them on Map and WeakMap when missing.
 */
type AnyMap = Map<unknown, unknown> | WeakMap<object, unknown>;

function define(proto: object, name: string, value: (this: AnyMap, ...args: never[]) => unknown) {
  if (!(name in proto)) {
    Object.defineProperty(proto, name, { value, writable: true, configurable: true });
  }
}

for (const proto of [Map.prototype, WeakMap.prototype]) {
  define(proto, 'getOrInsert', function (this: AnyMap, key: never, value: unknown) {
    if (!this.has(key)) this.set(key, value);
    return this.get(key);
  });
  define(
    proto,
    'getOrInsertComputed',
    function (this: AnyMap, key: never, compute: (key: unknown) => unknown) {
      if (!this.has(key)) this.set(key, compute(key));
      return this.get(key);
    },
  );
}
