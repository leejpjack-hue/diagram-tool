import { describe, expect, it } from 'vitest';
import { isDisallowedCrossSiteApiRequest, withSecurityHeaders } from '../../worker/security-headers';

describe('Worker security headers and cross-site API guard', () => {
  it('attaches baseline security headers to static asset responses', () => {
    const res = withSecurityHeaders(
      new Response('<html>ok</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('permissions-policy')).toContain('camera=()');
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin-allow-popups');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('sets no-store, CORP same-origin, and Vary on API responses and flags cross-site Fetch Metadata', () => {
    const apiRes = withSecurityHeaders(Response.json({ skills: [] }), { api: true });
    expect(apiRes.headers.get('cache-control')).toBe('no-store');
    expect(apiRes.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(apiRes.headers.get('vary')).toContain('Sec-Fetch-Site');

    expect(
      isDisallowedCrossSiteApiRequest(
        new Request('https://diagram-tool.teqcon.uk/api/skills', { headers: { 'Sec-Fetch-Site': 'cross-site' } }),
      ),
    ).toBe(true);
    expect(
      isDisallowedCrossSiteApiRequest(
        new Request('https://diagram-tool.teqcon.uk/api/skills', { headers: { 'Sec-Fetch-Site': 'same-origin' } }),
      ),
    ).toBe(false);
    expect(
      isDisallowedCrossSiteApiRequest(new Request('https://diagram-tool.teqcon.uk/api/skills')),
    ).toBe(false);
  });
});
