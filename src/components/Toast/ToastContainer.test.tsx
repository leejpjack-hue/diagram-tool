import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastContainer } from './ToastContainer';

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
});
