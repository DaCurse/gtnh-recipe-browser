// Timer chains are clamped in browsers. A message task still lets the worker
// receive cancellation and sort requests between chunks without that delay.
const searchYield = new MessageChannel();
const waitingSearches: Array<() => void> = [];
searchYield.port1.onmessage = () => waitingSearches.shift()?.();

export function yieldToWorkerMessages(): Promise<void> {
  return new Promise((resolve) => {
    waitingSearches.push(resolve);
    searchYield.port2.postMessage(null);
  });
}
