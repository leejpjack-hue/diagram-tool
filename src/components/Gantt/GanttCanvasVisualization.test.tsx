import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GanttCanvas } from './GanttCanvas';
import { GanttPanel } from './GanttPanel';
import { useGanttStore } from './ganttStore';

describe('GanttCanvas delayImpactVisualization storage validation', () => {
  beforeEach(() => {
    localStorage.clear();
    useGanttStore.setState({
      tasks: [
        {
          id: 't1',
          name: 'Build API',
          startDate: new Date('2026-08-01T00:00:00.000Z'),
          endDate: new Date('2026-08-06T00:00:00.000Z'),
          progress: 20,
          dependencies: [],
        },
      ],
      dependencies: [],
      selectedTaskId: null,
      selectedTaskIds: new Set(),
      showCriticalPath: false,
      criticalPathResult: null,
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('ignores malformed initial localStorage JSON without throwing or showing Clear Viz', () => {
    localStorage.setItem('delayImpactVisualization', JSON.stringify({ enabled: true, result: { affectedTasks: 'bad' } }));
    render(<GanttCanvas />);

    expect(screen.getByText('Build API')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Clear Viz/i })).not.toBeInTheDocument();
  });

  it('validates storage events, renders Clear Viz only for valid payloads, and clears storage cleanly', () => {
    render(<GanttCanvas />);

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'delayImpactVisualization',
          newValue: '{"enabled":true,"result":{"affectedTasks":[{"task":{"id":""}}]}}',
        }),
      );
    });
    expect(screen.queryByRole('button', { name: /Clear Viz/i })).not.toBeInTheDocument();

    const validPayload = JSON.stringify({
      enabled: true,
      result: {
        affectedTasks: [
          {
            task: { id: 't1', name: 'Build API' },
            originalStart: '2026-08-01T00:00:00.000Z',
            newStart: '2026-08-04T00:00:00.000Z',
            delayDays: 3,
            impactLevel: 'direct',
          },
        ],
        projectDelay: 3,
        criticalPathImpacted: true,
        riskLevel: 'high',
        riskScore: 80,
      },
    });
    localStorage.setItem('delayImpactVisualization', validPayload);

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'delayImpactVisualization',
          newValue: validPayload,
        }),
      );
    });

    const clearButton = screen.getByRole('button', { name: /Clear Viz/i });
    expect(clearButton).toBeInTheDocument();
    expect(screen.getByText('+3d')).toBeInTheDocument();

    fireEvent.click(clearButton);
    expect(localStorage.getItem('delayImpactVisualization')).toBeNull();
    expect(screen.queryByRole('button', { name: /Clear Viz/i })).not.toBeInTheDocument();
    expect(screen.queryByText('+3d')).not.toBeInTheDocument();
  });

  it('exposes accessible zoom, critical, column-width, and selection controls on GanttCanvas and GanttPanel', () => {
    useGanttStore.setState({
      tasks: [
        { id: 'g1', name: 'Phase 1', isGroup: true, startDate: new Date('2026-08-01T00:00:00Z'), endDate: new Date('2026-08-10T00:00:00Z'), progress: 50, dependencies: [] },
        { id: 't1', name: 'Design', parentId: 'g1', startDate: new Date('2026-08-01T00:00:00Z'), endDate: new Date('2026-08-04T00:00:00Z'), progress: 100, dependencies: [] },
        { id: 't2', name: 'Build', parentId: 'g1', startDate: new Date('2026-08-05T00:00:00Z'), endDate: new Date('2026-08-10T00:00:00Z'), progress: 20, dependencies: ['t1'] },
      ],
      dependencies: [{ predecessorId: 't1', successorId: 't2', type: 'FS', lag: 0 }],
      selectedTaskId: 't2',
      selectedTaskIds: new Set(['t1', 't2']),
      expandedGroups: new Set(),
      zoomLevel: 'week',
      widthScale: 1,
    });

    const { unmount } = render(<GanttCanvas />);
    expect(screen.getByRole('button', { name: 'Week' })).toHaveClass('active', 'bg-blue-600');
    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Day' })).toHaveClass('active', 'bg-blue-600');

    fireEvent.click(screen.getByRole('button', { name: 'Wider columns' }));
    expect(useGanttStore.getState().widthScale).toBeCloseTo(1.2);
    fireEvent.click(screen.getByRole('button', { name: 'Narrower columns' }));
    expect(useGanttStore.getState().widthScale).toBeCloseTo(1);

    fireEvent.click(screen.getByRole('button', { name: 'Clear task selection' }));
    expect(useGanttStore.getState().selectedTaskIds.size).toBe(0);
    unmount();

    render(<GanttPanel onAddTask={() => {}} />);
    const expandBtn = screen.getByRole('button', { name: 'Expand group Phase 1' });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(expandBtn);
    expect(screen.getByRole('button', { name: 'Collapse group Phase 1' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByText('Build'));
    const removeDepBtn = screen.getByRole('button', { name: 'Remove dependency Design' });
    fireEvent.click(removeDepBtn);
    expect(useGanttStore.getState().dependencies).toHaveLength(0);
  });
});
