/**
 * Runs a worker over items with a ceiling on how many are in flight. Pages are
 * uploaded a few at a time rather than all at once: a twelve-page batch fired
 * simultaneously invites API rate limits, while one at a time wastes the fact
 * that each page is an independent request.
 *
 * The worker is expected to handle its own failures — a rejection here would
 * strand the remaining runners.
 */
export async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      await worker(items[index], index);
    }
  });

  await Promise.all(runners);
}
