// 1 when two vectors point the same way, 0 when they have nothing in common. only the direction counts,
// so a long and a short text about the same dish come out close
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(`vectors differ in length: ${a.length} and ${b.length}`);
  }
  let dot = 0;
  let squaresA = 0;
  let squaresB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    squaresA += x * x;
    squaresB += y * y;
  }
  if (squaresA === 0 || squaresB === 0) {
    return 0;
  }
  return dot / (Math.sqrt(squaresA) * Math.sqrt(squaresB));
}

export type Scored<T> = { item: T; score: number };

// compares the query with every item. for a few hundred dishes that takes well under a millisecond,
// an index only pays off at tens of thousands
export function topK<T>(query: number[], items: { item: T; vector: number[] }[], k: number): Scored<T>[] {
  return items
    .map(({ item, vector }) => ({ item, score: cosineSimilarity(query, vector) }))
    .toSorted((a, b) => b.score - a.score)
    .slice(0, k);
}
