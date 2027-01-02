import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GanttBoardView } from './GanttBoardView';
import { GanttFilterBar } from './GanttFilterBar';
import { GanttPanel } from './GanttPanel';
import { GanttResourcePanel } from './GanttResourcePanel';
import { useGanttStore } from './ganttStore';

describe('GanttBoardView and GanttResourcePanel accessibility', () => {
  beforeEach(() => {
    useGanttStore.setState({
      tasks: [
        { id: 't1', name: 'Design API', startDate: new Date('2026-08-01T00:00:00Z'), endDate: new Date('2026-08-04T00:00:00Z'), progress: 0, assignee: 'Alice', color: '#3b82f6', dependencies: [] },
        { id: 't2', name: 'Build UI', startDate: new Date('2026-08-02T00:00:00Z'), endDate: new Date('2026-08-06T00:00:00Z'), progress: 40, assignee: 'Bob', color: '#10b981', dependencies: [] },
      ],
      dependencies: [],
      selectedTaskId: null,
      selectedTaskIds: new Set(),
      filter: { search: '', assignee: null, status: 'all', criticalOnly: false, dateRange: { start: null, end: null } },
      criticalPathResult: null,
    });
  });

  it('selects tasks via buttons and moves cards across columns via status select', () => {
    render(<GanttBoardView />);
    expect(screen.getByRole('heading', { level: 3, name: 'Not started' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'In progress' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Done' })).toBeInTheDocument();

    const todoCol = screen.getByRole('region', { name: 'Not started' });
    const doneCol = screen.getByRole('region', { name: 'Done' });
    const designBtn = within(todoCol).getByRole('button', { name: /Design API/i });
    expect(designBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(designBtn);
    expect(useGanttStore.getState().selectedTaskId).toBe('t1');
    expect(designBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(screen.getByRole('combobox', { name: 'Status for Design API' }), { target: { value: 'done' } });
    expect(useGanttStore.getState().tasks.find(t => t.id === 't1')?.progress).toBe(100);
    expect(within(doneCol).getByRole('button', { name: /Design API/i })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: 'Status for Design API' }), { target: { value: 'doing' } });
    expect(useGanttStore.getState().tasks.find(t => t.id === 't1')?.progress).toBe(50);
  });

  it('renders resource cards as native toggle buttons with aria-pressed', () => {
    render(<GanttResourcePanel />);
    const aliceBtn = screen.getByRole('button', { name: /Alice/i });
    expect(aliceBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(aliceBtn);
    expect(useGanttStore.getState().filter.assignee).toBe('Alice');
    expect(screen.getByRole('button', { name: /Alice/i })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: /Alice/i }));
    expect(useGanttStore.getState().filter.assignee).toBeNull();
    expect(screen.getByRole('button', { name: /Alice/i })).toHaveAttribute('aria-pressed', 'false');
  });

  it('renders SVG filter icons in GanttFilterBar and accessible keyboard task rows and labels in GanttPanel', () => {
    const { container, unmount } = render(<GanttFilterBar />);
    expect(container.querySelectorAll('.filter-group svg[aria-hidden="true"]').length).toBe(3);
    expect(container.textContent).not.toMatch(/[🔍👤📊]/u);
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAttribute('type', 'button');
    unmount();

    const panel = render(<GanttPanel onAddTask={vi.fn()} />);
    expect(panel.container.textContent).not.toMatch(/[📁👤]/u);
    const designBtn = screen.getByRole('button', { name: /Design API/i });
    expect(designBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(designBtn);
    expect(screen.getByRole('button', { name: /Design API/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/Progress:/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Start')).toBeInTheDocument();
    expect(screen.getByLabelText('End')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set colour #3b82f6' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Add Task' }));
    expect(screen.getByLabelText('Task Name')).toBeInTheDocument();
    expect(screen.getByLabelText('Start Date')).toBeInTheDocument();
    expect(screen.getByLabelText('End Date')).toBeInTheDocument();
    expect(screen.getByLabelText('Assignee (optional)')).toBeInTheDocument();
  });
});
