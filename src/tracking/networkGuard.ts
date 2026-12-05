/**
 * Privacy guard for the MediaPipe runtime.
 *
 * @mediapipe/tasks-vision 1.3.0 ships a usage logger that periodically POSTs
 * performance statistics (task type, OS, latency — no images) to
 * https://odml.pa.googleapis.com/v1/log. There is no public option to turn it
 * off. This app promises that nothing leaves the device, so inside the
 * detector context every fetch to another origin is answered locally with an
 * empty 204 and never reaches the network. (The site CSP `connect-src 'self'`
 * blocks it as a second line of defence.)
 */
let installed = false;
export let blockedRequests = 0;

export function installNetworkGuard() {
  if (installed || typeof fetch !== 'function') return;
  installed = true;
  const realFetch = globalThis.fetch.bind(globalThis);
  const origin = globalThis.location?.origin;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let allowed = true;
    try {
      const u = new URL(url, globalThis.location?.href);
      allowed = u.protocol === 'blob:' || u.protocol === 'data:' || u.origin === origin;
    } catch {
      allowed = true; // relative / unparsable: same-origin by definition
    }
    if (allowed) return realFetch(input, init);
    blockedRequests++;
    return Promise.resolve(new Response(null, { status: 204 }));
  };
}
