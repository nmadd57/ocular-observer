/** Turns on multi-core WebAssembly. The first visit reloads once to pick up the headers. */
export async function isolate(): Promise<void> {
  const flag = "ocular.isolating";
  if (self.crossOriginIsolated) return sessionStorage.removeItem(flag);
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}isolate.js`);
    await navigator.serviceWorker.ready;
    // Once only: some browsers refuse isolation, and must not be reloaded forever.
    if (!sessionStorage.getItem(flag)) {
      sessionStorage.setItem(flag, "1");
      location.reload();
    }
  } catch {
    // Everything still works on one core.
  }
}
