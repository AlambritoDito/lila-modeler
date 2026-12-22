/**
 * `record[key]` only when the record has the key itself. Ids of a model or a scenario key plain
 * objects, and one that is absent must read as `undefined`, not as the member `constructor` or
 * `toString` that every object inherits (#762).
 */
export function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}
