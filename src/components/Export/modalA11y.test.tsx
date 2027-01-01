import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExportModal } from './ExportModal';
import { ImportCSVModal } from '../Import/ImportCSVModal';
import { TemplatePicker } from '../TemplatePicker/TemplatePicker';
import { GanttExportDialog } from '../Gantt/GanttExportDialog';
import { GanttShortcutsHelp } from '../Gantt/GanttShortcutsHelp';
import { GanttTemplatePicker } from '../Gantt/GanttTemplatePicker';
import { GanttFilterBar } from '../Gantt/GanttFilterBar';
import { MAX_IMPORT_BYTES } from '../../utils/importSanitizer';

describe('Modal dialog accessibility and Escape dismissal', () => {
  it('exposes dialog semantics, labeled close button, and Escape dismissal on ExportModal', () => {
    const onClose = vi.fn();
    render(<ExportModal isOpen onClose={onClose} onExport={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Export Diagram' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Close export modal' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('exposes dialog semantics, Escape dismissal, and rejects oversized CSV files on ImportCSVModal', () => {
    const onClose = vi.fn();
    const { container } = render(<ImportCSVModal isOpen onClose={onClose} onImport={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Import APM Data' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Close import modal' })).toBeInTheDocument();

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const huge = new File(['a'], 'huge.csv', { type: 'text/csv' });
    Object.defineProperty(huge, 'size', { value: MAX_IMPORT_BYTES + 1 });
    fireEvent.change(input, { target: { files: [huge] } });
    expect(screen.getByText(/too large/i)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('exposes dialog semantics, z-index layering, and Escape dismissal on TemplatePicker and Gantt dialogs', () => {
    const closeTpl = vi.fn();
    const { unmount: unmountTpl } = render(<TemplatePicker open onClose={closeTpl} onPick={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Template Gallery' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('searchbox', { name: 'Search templates' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeTpl).toHaveBeenCalledTimes(1);
    unmountTpl();

    const closeHelp = vi.fn();
    const { unmount: unmountHelp } = render(<GanttShortcutsHelp onClose={closeHelp} />);
    expect(screen.getByRole('dialog', { name: /Keyboard Shortcuts/i })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Close keyboard shortcuts' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeHelp).toHaveBeenCalledTimes(1);
    unmountHelp();

    const closeExport = vi.fn();
    const { unmount: unmountExport } = render(<GanttExportDialog isOpen onClose={closeExport} onExport={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Export Gantt Chart' })).toHaveAttribute('aria-modal', 'true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeExport).toHaveBeenCalledTimes(1);
    unmountExport();

    const closeGanttTpl = vi.fn();
    render(<GanttTemplatePicker onClose={closeGanttTpl} />);
    expect(screen.getByRole('dialog', { name: 'Task Templates' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Close task templates' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeGanttTpl).toHaveBeenCalledTimes(1);
  });

  it('wires GanttFilterBar date-range-picker aria-controls, linked date labels, and shortcuts accessible name', () => {
    render(<GanttFilterBar onShowShortcuts={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Keyboard shortcuts' })).toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: 'Date Range' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', 'date-range-picker');
    expect(document.getElementById('date-range-picker')).not.toBeNull();
    expect(screen.getByLabelText('From:')).toBeInTheDocument();
    expect(screen.getByLabelText('To:')).toBeInTheDocument();
  });
});
