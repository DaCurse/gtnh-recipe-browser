/** Lets the page breathe during a long search, and stops the search once nobody waits for it. */
export function pauses(signal?: AbortSignal, report?: () => void): () => Promise<void> {
  let last = performance.now();
  return async () => {
    signal?.throwIfAborted();
    if (performance.now() - last < 30) return;
    report?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    last = performance.now();
    signal?.throwIfAborted();
  };
}
