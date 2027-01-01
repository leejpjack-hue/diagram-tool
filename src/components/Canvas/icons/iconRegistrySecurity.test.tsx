import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KindIcon, NodeIcon, ProviderIcon } from './index';
import { hasKindIcon, hasNodeIcon, hasProviderIcon } from './registry';
import { DelayImpactPanel } from '../../Gantt/DelayImpactPanel';
import { SequenceCanvas } from '../../Sequence/SequenceCanvas';
import { useDiagramStore } from '../../../store/diagramStore';

describe('Security & UI regressions: icon registry, DelayImpact storage, and SequenceCanvas zoom', () => {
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
        <ProviderIcon name="aws" />
      </div>,
    );

    expect(hasProviderIcon('aws')).toBe(true);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('provider-fallback')).toBeInTheDocument();
    expect(screen.getByText('kind-fallback')).toBeInTheDocument();
    expect(screen.getByText('node-fallback')).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('native code');
    expect(container.innerHTML).not.toContain('function ');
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

  it('exposes accessible zoom toolbar controls and updates zoom on SequenceCanvas', () => {
    useDiagramStore.setState({
      diagramMode: 'sequence',
      dslText: 'sequenceDiagram\nA->>B: Ping',
    });
    render(<SequenceCanvas />);
    expect(screen.getByRole('group', { name: 'Sequence zoom controls' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Reset zoom to 100% (currently 110%)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByRole('button', { name: 'Reset zoom to 100% (currently 100%)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fit diagram in view' })).toBeInTheDocument();
  });
});
