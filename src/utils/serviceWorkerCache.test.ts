import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

type Listener = (event: Record<string, unknown>) => void;

function loadServiceWorker(fetchImpl: (req: { url: string }) => Promise<FakeResponse>) {
  const listeners = new Map<string, Listener>();
  const store = new Map<string, Map<string, FakeResponse>>();
  const getCache = (name: string) => {
    let bucket = store.get(name);
    if (!bucket) {
      bucket = new Map();
      store.set(name, bucket);
    }
    return {
      addAll: vi.fn(async (keys: string[]) => {
        for (const k of keys) bucket!.set(k, makeResponse(`shell:${k}`));
      }),
      put: vi.fn(async (key: string | { url: string }, value: FakeResponse) => {
        const k = typeof key === 'string' ? key : new URL(key.url).pathname;
        bucket!.set(k, value);
      }),
    };
  };

  const caches = {
    open: vi.fn(async (name: string) => getCache(name)),
    keys: vi.fn(async () => [...store.keys()]),
    delete: vi.fn(async (name: string) => store.delete(name)),
    match: vi.fn(async (key: string | { url: string }) => {
      const k = typeof key === 'string' ? key : new URL(key.url).pathname;
      for (const bucket of store.values()) {
        if (bucket.has(k)) return bucket.get(k);
      }
      return undefined;
    }),
  };

  const selfObj = {
    location: { origin: 'https://diagram-tool.teqcon.uk' },
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => {}) },
  };

  const code = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8');
  vm.runInNewContext(code, { self: selfObj, caches, fetch: fetchImpl, URL, Set });
  return { listeners, store, caches };
}

interface FakeResponse {
  ok: boolean;
  type: string;
  body: string;
  headers: { get: (name: string) => string | null };
  clone: () => FakeResponse;
}

function makeResponse(body: string, opts?: { ok?: boolean; type?: string; cacheControl?: string }): FakeResponse {
  const headersMap = new Map<string, string>();
  if (opts?.cacheControl) headersMap.set('cache-control', opts.cacheControl);
  const res: FakeResponse = {
    ok: opts?.ok ?? true,
    type: opts?.type ?? 'basic',
    body,
    headers: { get: (n: string) => headersMap.get(n.toLowerCase()) ?? null },
    clone: () => makeResponse(body, opts),
  };
  return res;
}

describe('Service Worker caching isolation (public/sw.js)', () => {
  it('never overwrites cached / landing page when navigating to guide or verification pages', async () => {
    const fetchMock = vi.fn(async (req: { url: string }) => {
      const p = new URL(req.url).pathname;
      if (p === '/') return makeResponse('<html>landing</html>');
      if (p === '/sequence-diagram-from-text.html') return makeResponse('<html>sequence-guide</html>');
      if (p === '/google64b6c4e267d551f7.html') return makeResponse('google-site-verification: google64b6c4e267d551f7.html');
      return makeResponse('<html>other</html>');
    });

    const { listeners, store } = loadServiceWorker(fetchMock);
    const onFetch = listeners.get('fetch')!;

    const dispatchNav = async (pathname: string) => {
      let responded: Promise<FakeResponse> | null = null;
      onFetch({
        request: { method: 'GET', mode: 'navigate', url: `https://diagram-tool.teqcon.uk${pathname}` },
        respondWith: (p: Promise<FakeResponse>) => { responded = p; },
      });
      if (responded) await responded;
      await Promise.resolve();
    };

    await dispatchNav('/');
    await dispatchNav('/sequence-diagram-from-text.html');
    await dispatchNav('/google64b6c4e267d551f7.html');

    const cache = store.get('diagram-tool-shell-v4');
    expect(cache?.get('/')?.body).toBe('<html>landing</html>');
    expect(cache?.get('/sequence-diagram-from-text.html')?.body).toBe('<html>sequence-guide</html>');
    expect(cache?.has('/google64b6c4e267d551f7.html')).toBe(false);
  });

  it('skips caching no-store, non-basic, and /api/ responses and purges older cache versions on activate', async () => {
    const fetchMock = vi.fn(async (req: { url: string }) => {
      const p = new URL(req.url).pathname;
      if (p === '/secret.json') return makeResponse('{}', { cacheControl: 'no-store' });
      if (p === '/opaque.js') return makeResponse('x', { type: 'opaque' });
      return makeResponse('asset');
    });

    const { listeners, store } = loadServiceWorker(fetchMock);
    store.set('diagram-tool-shell-v3', new Map([['/', makeResponse('stale')]]));

    let activateDone: Promise<unknown> | null = null;
    listeners.get('activate')!({ waitUntil: (p: Promise<unknown>) => { activateDone = p; } });
    await activateDone;
    expect(store.has('diagram-tool-shell-v3')).toBe(false);

    const onFetch = listeners.get('fetch')!;
    let apiIntercepted = false;
    onFetch({
      request: { method: 'GET', mode: 'cors', url: 'https://diagram-tool.teqcon.uk/api/skills' },
      respondWith: () => { apiIntercepted = true; },
    });
    expect(apiIntercepted).toBe(false);

    for (const path of ['/secret.json', '/opaque.js', '/assets/app.js']) {
      let responded: Promise<FakeResponse> | null = null;
      onFetch({
        request: { method: 'GET', mode: 'no-cors', url: `https://diagram-tool.teqcon.uk${path}` },
        respondWith: (p: Promise<FakeResponse>) => { responded = p; },
      });
      if (responded) await responded;
      await Promise.resolve();
    }

    const cache = store.get('diagram-tool-shell-v4');
    expect(cache?.has('/secret.json')).toBe(false);
    expect(cache?.has('/opaque.js')).toBe(false);
    expect(cache?.get('/assets/app.js')?.body).toBe('asset');
  });

  it('installs the app shell, handles offline navigation fallbacks, and ignores POST or cross-origin requests', async () => {
    let offline = false;
    const fetchMock = vi.fn(async (req: { url: string }) => {
      if (offline) throw new Error('Network offline');
      const p = new URL(req.url).pathname;
      if (p === '/app' || p.startsWith('/app/')) return makeResponse('<html>app-shell</html>');
      if (p === '/sequence-diagram-from-text.html') return makeResponse('<html>seq-guide</html>');
      return makeResponse('<html>landing</html>');
    });

    const { listeners, store } = loadServiceWorker(fetchMock);
    let installDone: Promise<unknown> | null = null;
    listeners.get('install')!({ waitUntil: (p: Promise<unknown>) => { installDone = p; } });
    await installDone;
    expect(store.get('diagram-tool-shell-v4')?.has('/')).toBe(true);
    expect(store.get('diagram-tool-shell-v4')?.has('/app/')).toBe(true);

    const onFetch = listeners.get('fetch')!;
    const runFetch = async (request: { method: string; mode: string; url: string }): Promise<{ intercepted: boolean; response?: FakeResponse }> => {
      let responded: Promise<FakeResponse | undefined> | undefined;
      onFetch({ request, respondWith: (p: Promise<FakeResponse | undefined>) => { responded = p; } });
      if (!responded) return { intercepted: false };
      const response = await responded;
      await Promise.resolve();
      return { intercepted: true, response };
    };

    // POST and cross-origin requests bypass the SW completely.
    expect((await runFetch({ method: 'POST', mode: 'cors', url: 'https://diagram-tool.teqcon.uk/app/' })).intercepted).toBe(false);
    expect((await runFetch({ method: 'GET', mode: 'cors', url: 'https://evil.example/script.js' })).intercepted).toBe(false);
    expect((await runFetch({ method: 'GET', mode: 'no-cors', url: 'https://diagram-tool.teqcon.uk/google64b6c4e267d551f7.html' })).intercepted).toBe(false);

    // Online navigations populate their isolated cache keys.
    await runFetch({ method: 'GET', mode: 'navigate', url: 'https://diagram-tool.teqcon.uk/app' });
    await runFetch({ method: 'GET', mode: 'navigate', url: 'https://diagram-tool.teqcon.uk/sequence-diagram-from-text.html' });

    // Offline fallbacks serve the right route without cross-polluting / and /app/.
    offline = true;
    const offlineApp = await runFetch({ method: 'GET', mode: 'navigate', url: 'https://diagram-tool.teqcon.uk/app/board-1' });
    expect(offlineApp.response?.body).toBe('<html>app-shell</html>');

    const offlineGuide = await runFetch({ method: 'GET', mode: 'navigate', url: 'https://diagram-tool.teqcon.uk/sequence-diagram-from-text.html' });
    expect(offlineGuide.response?.body).toBe('<html>seq-guide</html>');

    const offlineUnknown = await runFetch({ method: 'GET', mode: 'navigate', url: 'https://diagram-tool.teqcon.uk/unknown-page' });
    expect(offlineUnknown.response?.body).toBe('shell:/');
  });
});
