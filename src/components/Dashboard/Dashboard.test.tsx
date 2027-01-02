import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from './Dashboard';
import { WORKSPACE_UNAVAILABLE_TITLE } from '../Workspace/WorkspaceStatus';
import type { Board } from '../../utils/boardManager';
import { clearLocalAuthoringError, rememberLocalAuthoringError } from '../../utils/localAuthoringError';
import {
  SHIPPED_AI_AGENT_LOOP_EXAMPLE,
  SHIPPED_DECISION_EXAMPLE,
  SHIPPED_EXAMPLE,
  shippedExampleResetPatch,
} from '../../examples/shippedExampleWorkflow';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listSpaces: vi.fn(),
  listTemplates: vi.fn(),
  listActivity: vi.fn(),
  getPreferences: vi.fn(),
  getStorageUsage: vi.fn(),
  subscribe: vi.fn(() => () => {}),
  markOpened: vi.fn(),
  importFromFile: vi.fn(),
  update: vi.fn(),
}));

vi.mock('../../utils/boardManager', async importOriginal => {
  const actual = await importOriginal<typeof import('../../utils/boardManager')>();
  return {
    ...actual,
    boardManager: {
      list: mocks.list,
      listSpaces: mocks.listSpaces,
      listTemplates: mocks.listTemplates,
      listActivity: mocks.listActivity,
      getPreferences: mocks.getPreferences,
      getStorageUsage: mocks.getStorageUsage,
      subscribe: mocks.subscribe,
      markOpened: mocks.markOpened,
      importFromFile: mocks.importFromFile,
      update: mocks.update,
    },
  };
});

function renderDashboard() {
  return render(
    <Dashboard onOpen={vi.fn()} onCreate={vi.fn()} onPublish={vi.fn()} notify={vi.fn()} />,
  );
}

beforeEach(() => {
  clearLocalAuthoringError();
  mocks.list.mockReset();
  mocks.importFromFile.mockReset();
  mocks.listSpaces.mockResolvedValue([]);
  mocks.listTemplates.mockResolvedValue([]);
  mocks.listActivity.mockResolvedValue([]);
  mocks.getPreferences.mockResolvedValue({
    id: 'dashboard',
    layout: 'grid',
    density: 'comfortable',
    sort: 'lastOpened',
    sidebarCollapsed: false,
  });
  mocks.getStorageUsage.mockResolvedValue({ usage: 0, quota: 0 });
  mocks.subscribe.mockReturnValue(() => {});
  mocks.markOpened.mockReset();
  mocks.update.mockReset();
  mocks.update.mockResolvedValue(undefined);
  mocks.markOpened.mockImplementation(async (id: string) => {
    const boards = await mocks.list() as Board[];
    return boards.find(board => board.id === id) ?? null;
  });
});

describe('Dashboard workspace recovery', () => {
  it('shows Local workspace unavailable on IndexedDB quota failure, not a blank board', async () => {
    const quota = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    mocks.list.mockRejectedValue(quota);

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-error-banner')).toHaveTextContent(WORKSPACE_UNAVAILABLE_TITLE);
    });
    expect(screen.getByText(/out of storage for local boards/i)).toBeInTheDocument();
    expect(screen.getByText('Your boards could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText('No boards here yet')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThan(0);
  });

  it('lists a skill-authored board on Home with an editable-text mark', async () => {
    const authored: Board = {
      id: 'skill-intake',
      title: 'Intake',
      description: '',
      mode: 'flow',
      dslText: 'diagram: flow\ntitle: Intake\nstart FNOL\n',
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
      lastOpenedAt: '2026-11-27T00:00:00.000Z',
      tags: [],
      starred: false,
      schemaVersion: 2,
      skillAuthored: true,
    };
    const plain: Board = { ...authored, id: 'plain', title: 'Notes', skillAuthored: undefined };
    mocks.list.mockResolvedValue([authored, plain]);

    renderDashboard();

    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Intake' })).toBeInTheDocument();
    expect(screen.getAllByTestId('skill-authored-mark').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('skill-authored-mark')[0]).toHaveTextContent('Written by a skill, editable as text');
    const notes = screen.getByRole('heading', { name: 'Notes' }).closest('article');
    const intake = screen.getByRole('heading', { name: 'Intake' }).closest('article');
    expect(notes).toBeTruthy();
    expect(intake).toBeTruthy();
    expect(notes).not.toHaveTextContent('Written by a skill, editable as text');
    expect(within(notes as HTMLElement).getByTestId('human-authored-mark')).toHaveTextContent('Written by a human');
    expect(within(intake as HTMLElement).queryByTestId('human-authored-mark')).not.toBeInTheDocument();
    expect(within(notes as HTMLElement).getByTestId('board-last-edited')).toHaveTextContent(/^Edited /);
    expect(within(notes as HTMLElement).getByTestId('board-last-edited')).toHaveAttribute('datetime', authored.updatedAt);
    expect(within(intake as HTMLElement).getByTestId('board-last-edited')).toHaveAttribute('datetime', authored.updatedAt);
    expect(within(notes as HTMLElement).getByRole('button', { name: 'Open as text' })).toBeInTheDocument();
    expect(within(intake as HTMLElement).getByRole('button', { name: 'Open as text' })).toBeInTheDocument();
  });

  it('opens a human-typed board and a skill board as text from Home', async () => {
    const authored: Board = {
      id: 'skill-intake',
      title: 'Intake',
      description: '',
      mode: 'flow',
      dslText: 'diagram: flow\ntitle: Intake\nstart FNOL\n',
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-26T12:00:00.000Z',
      lastOpenedAt: '2026-11-27T00:00:00.000Z',
      tags: [],
      starred: false,
      schemaVersion: 2,
      skillAuthored: true,
    };
    const plain: Board = { ...authored, id: 'plain', title: 'Notes', skillAuthored: undefined, updatedAt: '2026-11-25T08:00:00.000Z' };
    mocks.list.mockResolvedValue([authored, plain]);
    const onOpenAsText = vi.fn();
    render(
      <Dashboard onOpen={vi.fn()} onOpenAsText={onOpenAsText} onCreate={vi.fn()} onPublish={vi.fn()} notify={vi.fn()} />,
    );

    const notes = (await screen.findByRole('heading', { name: 'Notes' })).closest('article') as HTMLElement;
    const intake = screen.getByRole('heading', { name: 'Intake' }).closest('article') as HTMLElement;
    fireEvent.click(within(notes).getByRole('button', { name: 'Open as text' }));
    fireEvent.click(within(intake).getByRole('button', { name: 'Open as text' }));

    await waitFor(() => {
      expect(onOpenAsText).toHaveBeenCalledWith(expect.objectContaining({ id: 'plain', title: 'Notes', skillAuthored: undefined }));
      expect(onOpenAsText).toHaveBeenCalledWith(expect.objectContaining({ id: 'skill-intake', title: 'Intake', skillAuthored: true }));
    });
  });

  it('shows Local workspace unavailable when IndexedDB cannot be opened', async () => {
    mocks.list.mockRejectedValue(new Error('Unable to open local workspace storage.'));

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByTestId('workspace-error-banner')).toHaveTextContent(WORKSPACE_UNAVAILABLE_TITLE);
    });
    expect(screen.getByText('Unable to open local workspace storage.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Untitled/ })).not.toBeInTheDocument();
  });

  it('offers the typed AI workflow starter on Home alongside blank and workshop cards (#137)', async () => {
    mocks.list.mockResolvedValue([]);
    const onCreate = vi.fn();
    render(
      <Dashboard onOpen={vi.fn()} onCreate={onCreate} onPublish={vi.fn()} notify={vi.fn()} />,
    );

    const starterCard = await screen.findByTestId('template-card-flow-ai-workflow');
    expect(starterCard).toHaveTextContent('AI workflow');
    expect(starterCard).toHaveTextContent('Plain-words AI pipeline — Human ask, Model, Tool, Check, Reply');
    expect(screen.getByRole('button', { name: /Blank Workflow/i })).toBeInTheDocument();
    expect(screen.getByTestId('template-card-workshop-retro')).toBeInTheDocument();

    fireEvent.click(starterCard);
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'flow',
          title: 'AI workflow',
          templateSourceId: 'flow-ai-workflow',
          dslText: expect.stringContaining('diagram: flow'),
        }),
      );
    });
  });

  it('starts a blank Home workflow as typed steps (#151)', async () => {
    mocks.list.mockResolvedValue([]);
    const onCreate = vi.fn();
    render(
      <Dashboard onOpen={vi.fn()} onCreate={onCreate} onPublish={vi.fn()} notify={vi.fn()} />,
    );

    const blankFlow = await screen.findByTestId('home-blank-flow');
    expect(blankFlow).toHaveTextContent('Type the steps');
    fireEvent.click(blankFlow);
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'flow', asText: true }),
      );
    });
    expect(onCreate.mock.calls[0][0].dslText).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: /Blank Architecture/i }));
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledTimes(2);
    });
    expect(onCreate.mock.calls[1][0]).toEqual(expect.objectContaining({ mode: 'architecture' }));
    expect(onCreate.mock.calls[1][0].asText).toBeUndefined();
  });

  it('lists the shipped example on Home without a skill run (#158)', async () => {
    mocks.list.mockResolvedValue([]);
    const onCreate = vi.fn();
    render(
      <Dashboard onOpen={vi.fn()} onCreate={onCreate} onPublish={vi.fn()} notify={vi.fn()} />,
    );

    const card = await screen.findByTestId('shipped-example-card');
    expect(card).toHaveTextContent('Example: Approve a refund');
    expect(card).toHaveTextContent('Example workflow');
    expect(card).toHaveTextContent('not a skill-authored board');
    expect(card).not.toHaveTextContent('Written by a skill, editable as text');
    expect(screen.queryByTestId('skill-authored-mark')).not.toBeInTheDocument();
    expect(screen.getByTestId('shipped-example-reset')).toBeDisabled();

    fireEvent.click(screen.getByTestId('shipped-example-open'));
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
        mode: 'flow',
        title: SHIPPED_EXAMPLE.title,
        description: SHIPPED_EXAMPLE.description,
        dslText: SHIPPED_EXAMPLE.dsl,
        templateSourceId: SHIPPED_EXAMPLE.id,
      }));
    });
    expect(onCreate.mock.calls[0][0]).not.toHaveProperty('skillAuthored');
    expect(onCreate.mock.calls[0][0].dslText).toContain('Receive the request');
  });

  it('opens the example copy and resets it from the sealed fixture (#158)', async () => {
    const example: Board = {
      id: 'example-copy',
      title: 'Example: Approve a refund',
      description: 'edited',
      mode: 'flow',
      dslText: 'diagram: flow\ntitle: Approve a refund\n\nCount -> Review\n',
      createdAt: '2026-12-15T00:00:00.000Z',
      updatedAt: '2026-12-15T00:00:00.000Z',
      tags: [],
      starred: false,
      schemaVersion: 2,
      templateSourceId: SHIPPED_EXAMPLE.id,
    };
    mocks.list.mockResolvedValue([example]);
    const onOpen = vi.fn();
    const onCreate = vi.fn();
    const notify = vi.fn();
    render(
      <Dashboard onOpen={onOpen} onCreate={onCreate} onPublish={vi.fn()} notify={notify} />,
    );

    const card = await screen.findByTestId('shipped-example-card');
    expect(within(card).getByTestId('shipped-example-mark')).toHaveTextContent('Example workflow');
    const article = screen.getByRole('heading', { name: 'Example: Approve a refund' }).closest('article') as HTMLElement;
    expect(within(article).getByTestId('shipped-example-mark')).toHaveTextContent('Example workflow');
    expect(within(article).queryByTestId('skill-authored-mark')).not.toBeInTheDocument();
    expect(within(article).queryByTestId('human-authored-mark')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('shipped-example-open'));
    await waitFor(() => {
      expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({
        id: 'example-copy',
        templateSourceId: SHIPPED_EXAMPLE.id,
      }));
    });
    expect(onOpen.mock.calls[0][0].skillAuthored).toBeUndefined();
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('shipped-example-reset'));
    await waitFor(() => {
      expect(mocks.update).toHaveBeenCalledWith('example-copy', shippedExampleResetPatch());
    });
    expect(mocks.update.mock.calls[0][1].dslText).toBe(SHIPPED_EXAMPLE.dsl);
    expect(mocks.update.mock.calls[0][1]).not.toHaveProperty('skillAuthored');
    expect(notify).toHaveBeenCalledWith('success', 'Example reset');
  });

  it('lists the decision-and-else example beside Approve a refund and creates a human-owned copy (#185)', async () => {
    mocks.list.mockResolvedValue([]);
    const onCreate = vi.fn();
    render(
      <Dashboard onOpen={vi.fn()} onCreate={onCreate} onPublish={vi.fn()} notify={vi.fn()} />,
    );

    const linearCard = await screen.findByTestId('shipped-example-card');
    const decisionCard = await screen.findByTestId('shipped-example-decision-card');
    expect(linearCard).toHaveTextContent('Example: Approve a refund');
    expect(decisionCard).toHaveTextContent('Example: Review a draft reply');
    expect(within(decisionCard).getByTestId('shipped-example-mark')).toHaveTextContent('Example workflow');
    expect(decisionCard).toHaveTextContent('not a skill-authored board');
    expect(screen.queryByTestId('skill-authored-mark')).not.toBeInTheDocument();
    expect(screen.getByTestId('shipped-example-reset')).toBeDisabled();
    expect(screen.getByTestId('shipped-example-decision-reset')).toBeDisabled();

    fireEvent.click(screen.getByTestId('shipped-example-decision-open'));
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
        mode: 'flow',
        title: SHIPPED_DECISION_EXAMPLE.title,
        description: SHIPPED_DECISION_EXAMPLE.description,
        dslText: SHIPPED_DECISION_EXAMPLE.dsl,
        templateSourceId: SHIPPED_DECISION_EXAMPLE.id,
      }));
    });
    expect(onCreate.mock.calls[0][0]).not.toHaveProperty('skillAuthored');
  });

  it('opens and resets the decision example independently from the linear example (#185)', async () => {
    const decisionCopy: Board = {
      id: 'decision-copy',
      title: 'Example: Review a draft reply',
      description: 'edited',
      mode: 'flow',
      dslText: 'diagram: flow\ntitle: Review a draft reply\n\nA -> B\n',
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
      tags: [],
      starred: false,
      schemaVersion: 2,
      templateSourceId: SHIPPED_DECISION_EXAMPLE.id,
    };
    mocks.list.mockResolvedValue([decisionCopy]);
    const onOpen = vi.fn();
    const onCreate = vi.fn();
    const notify = vi.fn();
    render(
      <Dashboard onOpen={onOpen} onCreate={onCreate} onPublish={vi.fn()} notify={notify} />,
    );

    await screen.findByTestId('shipped-example-decision-card');
    expect(screen.getByTestId('shipped-example-reset')).toBeDisabled();
    expect(screen.getByTestId('shipped-example-decision-reset')).not.toBeDisabled();

    const article = screen.getByRole('heading', { name: 'Example: Review a draft reply' }).closest('article') as HTMLElement;
    expect(within(article).getByTestId('shipped-example-mark')).toHaveTextContent('Example workflow');
    expect(within(article).queryByTestId('skill-authored-mark')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('shipped-example-decision-open'));
    await waitFor(() => {
      expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({
        id: 'decision-copy',
        templateSourceId: SHIPPED_DECISION_EXAMPLE.id,
      }));
    });
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('shipped-example-decision-reset'));
    await waitFor(() => {
      expect(mocks.update).toHaveBeenCalledWith(
        'decision-copy',
        shippedExampleResetPatch(SHIPPED_DECISION_EXAMPLE),
      );
    });
    expect(notify).toHaveBeenCalledWith('success', 'Example reset');
  });

  it('lists the AI Agent Loop starter beside the existing typable examples (#203)', async () => {
    mocks.list.mockResolvedValue([]);
    const onCreate = vi.fn();
    render(
      <Dashboard onOpen={vi.fn()} onCreate={onCreate} onPublish={vi.fn()} notify={vi.fn()} />,
    );

    const linearCard = await screen.findByTestId('shipped-example-card');
    const decisionCard = await screen.findByTestId('shipped-example-decision-card');
    const loopCard = await screen.findByTestId('shipped-example-ai-agent-loop-card');
    expect(linearCard).toHaveTextContent('Example: Approve a refund');
    expect(decisionCard).toHaveTextContent('Example: Review a draft reply');
    expect(loopCard).toHaveTextContent('AI Agent Loop');
    expect(within(loopCard).getByTestId('shipped-example-mark')).toHaveTextContent('Example workflow');
    expect(loopCard).toHaveTextContent('not a skill-authored board');
    expect(screen.getByTestId('shipped-example-ai-agent-loop-reset')).toBeDisabled();

    fireEvent.click(screen.getByTestId('shipped-example-ai-agent-loop-open'));
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
        mode: 'flow',
        title: SHIPPED_AI_AGENT_LOOP_EXAMPLE.title,
        description: SHIPPED_AI_AGENT_LOOP_EXAMPLE.description,
        dslText: SHIPPED_AI_AGENT_LOOP_EXAMPLE.dsl,
        templateSourceId: SHIPPED_AI_AGENT_LOOP_EXAMPLE.id,
      }));
    });
    expect(onCreate.mock.calls[0][0]).not.toHaveProperty('skillAuthored');
  });

  it('opens and resets the AI Agent Loop copy independently (#203)', async () => {
    const loopCopy: Board = {
      id: 'ai-agent-loop-copy',
      title: 'AI Agent Loop',
      description: 'edited',
      mode: 'flow',
      dslText: 'diagram: flow\ntitle: AI Agent Loop\n\nA -> B\n',
      createdAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T00:00:00.000Z',
      tags: [],
      starred: false,
      schemaVersion: 2,
      templateSourceId: SHIPPED_AI_AGENT_LOOP_EXAMPLE.id,
    };
    mocks.list.mockResolvedValue([loopCopy]);
    const onOpen = vi.fn();
    const onCreate = vi.fn();
    const notify = vi.fn();
    render(
      <Dashboard onOpen={onOpen} onCreate={onCreate} onPublish={vi.fn()} notify={notify} />,
    );

    await screen.findByTestId('shipped-example-ai-agent-loop-card');
    expect(screen.getByTestId('shipped-example-reset')).toBeDisabled();
    expect(screen.getByTestId('shipped-example-decision-reset')).toBeDisabled();
    expect(screen.getByTestId('shipped-example-ai-agent-loop-reset')).not.toBeDisabled();

    fireEvent.click(screen.getByTestId('shipped-example-ai-agent-loop-open'));
    await waitFor(() => {
      expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({
        id: 'ai-agent-loop-copy',
        templateSourceId: SHIPPED_AI_AGENT_LOOP_EXAMPLE.id,
      }));
    });
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('shipped-example-ai-agent-loop-reset'));
    await waitFor(() => {
      expect(mocks.update).toHaveBeenCalledWith(
        'ai-agent-loop-copy',
        shippedExampleResetPatch(SHIPPED_AI_AGENT_LOOP_EXAMPLE),
      );
    });
    expect(notify).toHaveBeenCalledWith('success', 'Example reset');
  });
});

describe('failed local authoring on Home', () => {
  it('shows the fixture error and does not add a board', async () => {
    mocks.list.mockResolvedValue([]);
    mocks.importFromFile.mockRejectedValue(new Error('Local skill or MCP authoring failed. Expected }'));
    const notify = vi.fn();
    render(
      <Dashboard onOpen={vi.fn()} onCreate={vi.fn()} onPublish={vi.fn()} notify={notify} />,
    );
    await screen.findByRole('heading', { name: 'Home' });

    const file = new File(['{}'], 'failed-local-source.board.json', { type: 'application/json' });
    fireEvent.change(screen.getByTestId('dashboard-import-file'), { target: { files: [file] } });

    const alert = await screen.findByTestId('local-authoring-error');
    expect(alert).toHaveTextContent('Local skill or MCP authoring failed. Expected }');
    expect(alert.textContent ?? '').not.toMatch(/cloud|retry|remote agent/i);
    expect(within(alert).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Broken intake' })).not.toBeInTheDocument();
    expect(notify).not.toHaveBeenCalled();
  });

  it('shows a remembered skill failure when returning to Home', async () => {
    mocks.list.mockResolvedValue([]);
    rememberLocalAuthoringError('Skill unavailable.');
    render(
      <Dashboard onOpen={vi.fn()} onCreate={vi.fn()} onPublish={vi.fn()} notify={vi.fn()} />,
    );

    const alert = await screen.findByTestId('local-authoring-error');
    expect(alert).toHaveTextContent('Local skill or MCP authoring failed. Skill unavailable.');
    expect(alert.textContent ?? '').not.toMatch(/cloud|retry|remote agent/i);
    expect(within(alert).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('heading', { name: /Untitled/ })).not.toBeInTheDocument();
  });
});

describe('Dashboard security and accessibility hardening', () => {
  const baseBoard: Board = {
    id: 'b-safe',
    title: 'Safe Board',
    description: '',
    mode: 'flow',
    dslText: 'diagram: flow\ntitle: Safe Board\nstart A\nA -> B\nend B',
    createdAt: '2026-12-24T00:00:00.000Z',
    updatedAt: '2026-12-24T00:00:00.000Z',
    lastOpenedAt: '2026-12-24T00:00:00.000Z',
    tags: [],
    starred: false,
    schemaVersion: 2,
  };

  it('blocks remote URL and SVG data URI board thumbnails while allowing safe raster data URLs', async () => {
    const safePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    mocks.list.mockResolvedValue([
      { ...baseBoard, id: 'b-remote', title: 'Remote Thumb', thumbnail: 'https://tracker.example/pixel.png' },
      { ...baseBoard, id: 'b-svg', title: 'Svg Thumb', thumbnail: 'data:image/svg+xml;base64,PHN2Zy8+' },
      { ...baseBoard, id: 'b-png', title: 'Png Thumb', thumbnail: safePng },
    ]);

    renderDashboard();

    const remoteCard = (await screen.findByRole('heading', { name: 'Remote Thumb' })).closest('article') as HTMLElement;
    const svgCard = screen.getByRole('heading', { name: 'Svg Thumb' }).closest('article') as HTMLElement;
    const pngCard = screen.getByRole('heading', { name: 'Png Thumb' }).closest('article') as HTMLElement;

    expect(remoteCard.querySelector('img')).toBeNull();
    expect(svgCard.querySelector('img')).toBeNull();
    const img = pngCard.querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', safePng);
  });

  it('exposes accessible search and mobile-visible card actions', async () => {
    mocks.list.mockResolvedValue([baseBoard]);

    renderDashboard();

    await screen.findByRole('heading', { name: 'Safe Board' });
    expect(screen.getByRole('searchbox', { name: 'Search boards' })).toBeInTheDocument();

    const card = screen.getByRole('heading', { name: 'Safe Board' }).closest('article') as HTMLElement;
    const actionsBtn = within(card).getByRole('button', { name: 'Actions for Safe Board' });
    const starBtn = within(card).getByRole('button', { name: 'Star board' });
    expect(actionsBtn).toHaveAttribute('aria-expanded', 'false');
    expect(actionsBtn).toHaveAttribute('aria-haspopup', 'menu');
    expect(actionsBtn.className).toContain('opacity-100');
    expect(starBtn.className).toContain('opacity-100');
  });
});
