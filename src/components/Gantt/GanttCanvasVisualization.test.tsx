import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GanttCanvas } from './GanttCanvas';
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
});
