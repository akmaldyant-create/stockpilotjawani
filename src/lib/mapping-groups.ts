export function groupRowsByOrderedKeys<T>(
  orderedKeys: string[],
  rows: T[],
  keyOf: (row: T) => string,
) {
  const grouped = new Map(orderedKeys.map((key) => [key, [] as T[]]));
  for (const row of rows) grouped.get(keyOf(row))?.push(row);
  return orderedKeys.map((key) => ({ key, rows: grouped.get(key) ?? [] }));
}
