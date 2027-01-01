import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KindIcon, NodeIcon, ProviderIcon } from './index';
import { hasKindIcon, hasNodeIcon, hasProviderIcon } from './registry';
import { generatePrintContent } from '../../Gantt/ganttPrint';
import { parseNodeDSL } from '../../../utils/clipboardUtils';
import { DelayImpactPanel } from '../../Gantt/DelayImpactPanel';

describe('Security regressions: icon registry, print HTML escaping, clipboard DSL, and DelayImpact storage', () => {
  it('blocks Object.prototype keys from resolving in icon registries or injecting native code into DOM', () => {
    for (const key of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__']) {
      expect(hasProviderIcon(key)).toBe(false);
      expect(hasKindIcon(key)).toBe(false);
      expect(hasNodeIcon(key)).toBe(false);
    }

    const { container } = render(
      <div>
        <ProviderIcon name="toString" fallback={<span>provider-fallback</span>} />
        <KindIcon name="constructor" fallback={<span>kind-fallback</span>} />
        <NodeIcon name="valueOf" fallback={<span>node-fallback</span>} />
      </div>,
    );

    expect(screen.getByText('provider-fallback')).toBeInTheDocument();
    expect(screen.getByText('kind-fallback')).toBeInTheDocument();
    expect(screen.getByText('node-fallback')).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('native code');
    expect(container.innerHTML).not.toContain('function ');
  });

  it('escapes HTML entities in generatePrintContent and sanitizes taskCount', () => {
    const html = generatePrintContent(
      '<img src=x onerror="alert(1)"> & \'Roadmap\'',
      new Date('2026-02-01T00:00:00Z'),
      new Date('2026-02-10T00:00:00Z'),
      Number.NaN,
    );
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;Roadmap&#39;');
    expect(html).toContain('0 tasks');
  });

  it('drops prototype-polluting keys when parsing clipboard node DSL', () => {
    const parsed = parseNodeDSL(
      'service Gateway {\n  __proto__: polluted\n  constructor: bad\n  prototype: bad\n  tech: NodeJS\n}',
    );
    expect(parsed).not.toBeNull();
    expect(Object.getPrototypeOf(parsed!.properties)).toBeNull();
    expect(parsed!.properties.tech).toBe('NodeJS');
    expect('__proto__' in parsed!.properties).toBe(false);
    expect('constructor' in parsed!.properties).toBe(false);
    expect('prototype' in parsed!.properties).toBe(false);
  });

  it('handles restricted localStorage without throwing in DelayImpactPanel', () => {
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    try {
      render(
        <DelayImpactPanel
          tasks={[
            {
              id: 't1',
              name: 'Build API',
              startDate: new Date('2026-03-01T00:00:00Z'),
              endDate: new Date('2026-03-05T00:00:00Z'),
              progress: 50,
              dependencies: [],
            },
          ]}
          dependencies={[]}
        />,
      );
      fireEvent.change(screen.getByLabelText('Select Task to Delay'), { target: { value: 't1' } });
      fireEvent.click(screen.getByRole('button', { name: /Analyze Impact/i }));
      expect(() => fireEvent.click(screen.getByRole('button', { name: /Visualize on Gantt/i }))).not.toThrow();
      expect(() => fireEvent.click(screen.getByRole('button', { name: 'Reset' }))).not.toThrow();
    } finally {
      setSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});
