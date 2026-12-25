// Small in-memory "stale-while-revalidate" wrapper for a read-only async loader.
//  - fresh (< freshMs): return the cached value, no database call
//  - stale (< maxStaleMs): return the cached value immediately and refresh in the background
//  - empty/expired: wait for the loader (one shared call, even for concurrent visitors)
// If a refresh fails while a cached value exists, the cached value keeps being served.
export function createStaleCache(loader, {
  freshMs = 5 * 60 * 1000,
  maxStaleMs = 24 * 60 * 60 * 1000,
  now = () => Date.now(),
  onBackgroundError = () => {},
} = {}) {
  let value;
  let hasValue = false;
  let loadedAt = 0;
  let inFlight = null;

  function refresh() {
    if (!inFlight) {
      inFlight = Promise.resolve()
        .then(() => loader())
        .then((result) => {
          value = result;
          hasValue = true;
          loadedAt = now();
          return result;
        })
        .finally(() => { inFlight = null; });
    }
    return inFlight;
  }

  return async function get() {
    if (hasValue) {
      const age = now() - loadedAt;
      if (age < freshMs) return value;
      if (age < maxStaleMs) {
        refresh().catch(onBackgroundError);
        return value;
      }
    }
    return refresh();
  };
}
