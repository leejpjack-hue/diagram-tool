import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastContainer } from './ToastContainer';
import { ShapeLibrary } from '../Panel/ShapeLibrary';
import { ResourceWorkloadPanel } from '../Gantt/ResourceWorkloadPanel';
import { GanttBaselinePanel } from '../Gantt/GanttBaselinePanel';
import { useDiagramStore } from '../../store/diagramStore';

describe('ToastContainer accessibility and WCAG AA contrast classes', () => {
  it('renders a Notifications region landmark, high-contrast status surfaces, and accessible dismiss control', () => {
    const onRemove = vi.fn();
    render(
      <ToastContainer
        toasts={[
          { id: '1', type: 'success', message: 'Board saved', duration: 0 },
          { id: '2', type: 'warning', message: 'Large board', duration: 0 },
          { id: '3', type: 'error', message: 'Import failed', duration: 0 },
          { id: '4', type: 'info', message: 'Tip ready', duration: 0 },
        ]}
        onRemove={onRemove}
      />,
    );

    const region = screen.getByRole('region', { name: 'Notifications' });
    expect(region).toBeInTheDocument();
    expect(region.className).toContain('z-[150]');
    expect(region.className).toContain('bottom-4');
    expect(region.className).toContain('sm:top-24');

    const items = screen.getAllByTestId('toast-item');
    expect(items).toHaveLength(4);
    expect(items[0].className).toContain('bg-emerald-700');
    expect(items[1].className).toContain('bg-amber-800');
    expect(items[2].className).toContain('bg-red-700');
    expect(items[3].className).toContain('bg-blue-700');
    expect(items[0].className).toContain('motion-reduce:animate-none');
    expect(items[2]).toHaveAttribute('role', 'alert');

    const closeButtons = screen.getAllByRole('button', { name: '×' });
    expect(closeButtons[0]).toHaveAttribute('type', 'button');
    fireEvent.click(closeButtons[0]);
    expect(onRemove).toHaveBeenCalledWith('1');
  });

  it('renders nothing when empty and dispatches toast action callbacks cleanly', () => {
    const onRemove = vi.fn();
    const onSelect = vi.fn();
    const { container, rerender } = render(<ToastContainer toasts={[]} onRemove={onRemove} />);
    expect(container.firstChild).toBeNull();

    rerender(
      <ToastContainer
        toasts={[{ id: 'a', type: 'success', message: 'Built', duration: 0, action: { label: 'Walk through', onSelect } }]}
        onRemove={onRemove}
      />,
    );
    const item = screen.getByTestId('toast-item');
    expect(item).toHaveAttribute('role', 'status');
    expect(item).toHaveAttribute('aria-live', 'polite');

    fireEvent.click(screen.getByTestId('toast-action'));
    expect(onRemove).toHaveBeenCalledWith('a');
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('exposes accessible close buttons and shape button types in Gantt panels and ShapeLibrary', () => {
    const closeWorkload = vi.fn();
    const { unmount: unmountWorkload } = render(<ResourceWorkloadPanel onClose={closeWorkload} />);
    const workloadClose = screen.getByRole('button', { name: 'Close resource workload' });
    expect(workloadClose).toHaveAttribute('type', 'button');
    fireEvent.click(workloadClose);
    expect(closeWorkload).toHaveBeenCalledTimes(1);
    unmountWorkload();

    const closeBaseline = vi.fn();
    const { unmount: unmountBaseline } = render(<GanttBaselinePanel onClose={closeBaseline} />);
    const baselineClose = screen.getByRole('button', { name: 'Close baseline comparison' });
    expect(baselineClose).toHaveAttribute('type', 'button');
    fireEvent.click(baselineClose);
    expect(closeBaseline).toHaveBeenCalledTimes(1);
    unmountBaseline();

    useDiagramStore.setState({ diagramMode: 'flow', dslText: 'diagram: flow\n' });
    render(<ShapeLibrary />);
    fireEvent.click(screen.getByRole('button', { name: 'Shapes' }));
    const processBtn = screen.getByTitle('Add a process to the diagram');
    expect(processBtn).toHaveAttribute('type', 'button');
    expect(processBtn.className).toContain('focus-visible:ring-2');
  });
});
