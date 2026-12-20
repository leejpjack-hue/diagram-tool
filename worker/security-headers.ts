export const BASE_SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['x-content-type-options', 'nosniff'],
  ['x-frame-options', 'DENY'],
  ['referrer-policy', 'strict-origin-when-cross-origin'],
  ['permissions-policy', 'camera=(), geolocation=(), microphone=()'],
  ['cross-origin-opener-policy', 'same-origin-allow-popups'],
  ['content-security-policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"],
];

export function withSecurityHeaders(response: Response, options?: { api?: boolean }): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of BASE_SECURITY_HEADERS) {
    if (!headers.has(name)) headers.set(name, value);
  }
  if (options?.api) {
    headers.set('cache-control', 'no-store');
    headers.set('cross-origin-resource-policy', 'same-origin');
    headers.set('vary', 'Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function isDisallowedCrossSiteApiRequest(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  return site === 'cross-site';
}
