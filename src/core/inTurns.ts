// Fifty studies are fifty calls, a few at a time.
export async function inTurns<T, R>(items: T[], work: (item: T) => Promise<R>, at = 6): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(at, items.length) }, worker));
  return out;
}
