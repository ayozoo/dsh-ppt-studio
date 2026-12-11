// These layout entries have no IDs in the deck format. Keep repeated entries
// distinct while retaining the same keys if unrelated entries are reordered.
export function withItemKeys<T>(items: readonly T[], identity: (item: T) => string) {
  const occurrences = new Map<string, number>()
  return items.map((value) => {
    const id = identity(value)
    const count = (occurrences.get(id) ?? 0) + 1
    occurrences.set(id, count)
    return { value, key: JSON.stringify([id, count]) }
  })
}
