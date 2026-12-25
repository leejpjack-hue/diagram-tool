import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { triggerDownload } from './presentationExport';
import { exportGanttChart } from '../components/Gantt/exportUtils';
import { IconStylePicker } from '../components/Canvas/IconStylePicker';
import { useDiagramStore } from '../store/diagramStore';

describe('Export hygiene and IconStylePicker ARIA semantics', () => {
  it('revokes blob URLs in triggerDownload without revoking data URLs', () => {
    vi.useFakeTimers();
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      triggerDownload('blob:https://example.test/123', 'deck.pdf');
      triggerDownload('data:image/png;base64,AAAA', 'deck.png');
      vi.runAllTimers();
      expect(revoke).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledWith('blob:https://example.test/123');
    } finally {
      click.mockRestore();
      revoke.mockRestore();
      vi.useRealTimers();
    }
  });

  it('emits valid SVG with a single xmlns attribute from Gantt export', async () => {
    let capturedBlob: Blob | null = null;
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return 'blob:mock-gantt-svg';
    });
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const host = document.createElement('div');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '600');
      svg.setAttribute('height', '200');
      host.appendChild(svg);

      await exportGanttChart(
        host,
        { format: 'svg', includeTaskList: true, dateRange: 'current' },
        'Q1 Plan',
      );
      expect(capturedBlob).not.toBeNull();
      const text = await capturedBlob!.text();
      expect(text).toContain('<?xml version="1.0" encoding="UTF-8"?>');
      const openTag = text.match(/<svg\b[^>]*>/)?.[0] ?? '';
      expect((openTag.match(/\bxmlns="http:\/\/www\.w3\.org\/2000\/svg"/g) ?? []).length).toBe(1);
    } finally {
      click.mockRestore();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('exposes aria-selected on role=option inside IconStylePicker listbox', () => {
    useDiagramStore.setState({ diagramMode: 'flow', iconStyle: 'clean', isReadOnlyShared: false });
    render(<IconStylePicker />);
    fireEvent.click(screen.getByTestId('icon-style-picker'));
    const clean = screen.getByTestId('icon-style-option-clean');
    const line = screen.getByTestId('icon-style-option-line');
    expect(clean).toHaveAttribute('role', 'option');
    expect(clean).toHaveAttribute('aria-selected', 'true');
    expect(clean).not.toHaveAttribute('aria-checked');
    expect(line).toHaveAttribute('aria-selected', 'false');
  });
});
