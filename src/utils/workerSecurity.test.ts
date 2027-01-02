import { describe, expect, it, vi } from 'vitest';
import { isDisallowedCrossSiteApiRequest, withSecurityHeaders } from '../../worker/security-headers';
import { createVerifiedR2SkillSource, type R2BucketLike } from '../../worker/skill-sources';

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
    expect(res.headers.get('strict-transport-security')).toBe('max-age=300');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('sets no-store, CORP same-origin, and Vary on API responses and blocks cross-site Fetch Metadata or Origin mismatch', () => {
    const apiRes = withSecurityHeaders(Response.json({ skills: [] }), { api: true });
    expect(apiRes.headers.get('cache-control')).toBe('no-store');
    expect(apiRes.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(apiRes.headers.get('vary')).toContain('Origin');
    expect(apiRes.headers.get('vary')).toContain('Sec-Fetch-Site');

    expect(
      isDisallowedCrossSiteApiRequest(
        new Request('https://diagram-tool.teqcon.uk/api/skills', { headers: { 'Sec-Fetch-Site': 'cross-site' } }),
      ),
    ).toBe(true);
    expect(
      isDisallowedCrossSiteApiRequest(
        new Request('https://diagram-tool.teqcon.uk/api/skills/type-to-flow/run', {
          method: 'POST',
          headers: { Origin: 'https://evil.example' },
        }),
      ),
    ).toBe(true);
    expect(
      isDisallowedCrossSiteApiRequest(
        new Request('https://diagram-tool.teqcon.uk/api/skills/type-to-flow/run', {
          method: 'POST',
          headers: { Origin: 'null' },
        }),
      ),
    ).toBe(true);
    expect(
      isDisallowedCrossSiteApiRequest(
        new Request('https://diagram-tool.teqcon.uk/api/skills', {
          headers: { 'Sec-Fetch-Site': 'same-origin', Origin: 'https://diagram-tool.teqcon.uk' },
        }),
      ),
    ).toBe(false);
    expect(
      isDisallowedCrossSiteApiRequest(new Request('https://diagram-tool.teqcon.uk/api/skills')),
    ).toBe(false);
  });

  it('skips prototype-pollution and traversal keys when loading R2 skill sources', async () => {
    const fetchedKeys: string[] = [];
    const bucket: R2BucketLike = {
      list: vi.fn().mockResolvedValue({
        objects: [
          { key: 'agents:skills/demo/SKILL.md', size: 12 },
          { key: 'agents:skills/demo/__proto__', size: 10 },
          { key: 'agents:skills/demo/constructor', size: 10 },
          { key: 'agents:skills/demo/../escape.txt', size: 10 },
        ],
        truncated: false,
      }),
      get: vi.fn().mockImplementation(async (key: string) => {
        fetchedKeys.push(key);
        return { size: 12, text: async () => 'invalid' };
      }),
    };

    const source = createVerifiedR2SkillSource(bucket);
    const listed = await source.list();
    expect(listed.ok).toBe(true);
    expect(fetchedKeys).toEqual(['agents:skills/demo/SKILL.md']);
  });
});
