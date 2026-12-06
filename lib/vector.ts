/** Vecteurs stockés en BLOB (Float32) dans SQLite + similarité cosinus en JS. Pur, testé. */

export function toBlob(v: number[] | null | undefined): Buffer | null {
  if (!v?.length) return null;
  return Buffer.from(new Float32Array(v).buffer);
}

export function fromBlob(b: Buffer | Uint8Array | null | undefined): Float32Array | null {
  if (!b || b.byteLength === 0 || b.byteLength % 4 !== 0) return null;
  // Copie : le Buffer de SQLite peut ne pas être aligné sur 4 octets.
  const copy = new Uint8Array(b.byteLength);
  copy.set(b);
  return new Float32Array(copy.buffer);
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/** Les k éléments les plus proches de `query`, au-dessus de `min`. */
export function topK<T extends { embedding: Buffer | null }>(
  rows: T[],
  query: number[],
  k: number,
  min = 0,
): Array<Omit<T, "embedding"> & { score: number }> {
  const scored: Array<Omit<T, "embedding"> & { score: number }> = [];
  for (const row of rows) {
    const v = fromBlob(row.embedding);
    if (!v) continue;
    const score = cosine(query, v);
    if (score < min) continue;
    const { embedding: _e, ...rest } = row;
    scored.push({ ...rest, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, k);
}
