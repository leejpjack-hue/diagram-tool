import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDiagramStore } from './diagramStore';

const A = 'diagram: flow\ntitle: A\nOne -> Two';
const B = 'diagram: flow\ntitle: B\nOne -> Two -> Three';
const C = 'diagram: flow\ntitle: C\nOne -> Two -> Three -> Four';

/** Reset to a board with no history so each test starts from a known tip. */
function freshBoard(text: string) {
  const store = useDiagramStore.getState();
  store.setDslText(text, false);
  store.clearHistory();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
  freshBoard(A);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('typed-steps undo history (DT-157)', () => {
  it('a settled typed edit becomes an undo step and redo restores it', () => {
    const store = useDiagramStore.getState();
    store.commitTypedStepsDsl(B);
    expect(useDiagramStore.getState().dslText).toBe(B);
    expect(useDiagramStore.getState().canUndo()).toBe(true);

    useDiagramStore.getState().undo();
    expect(useDiagramStore.getState().dslText).toBe(A);

    useDiagramStore.getState().redo();
    expect(useDiagramStore.getState().dslText).toBe(B);
  });

  it('consecutive typed edits inside the coalesce window merge into one step', () => {
    const store = useDiagramStore.getState();
    store.commitTypedStepsDsl(B);
    store.commitTypedStepsDsl(C);

    // One undo returns to the board before the typing, not to the middle text.
    useDiagramStore.getState().undo();
    expect(useDiagramStore.getState().dslText).toBe(A);
    expect(useDiagramStore.getState().canUndo()).toBe(false);
  });

  it('typed edits beyond the coalesce window are separate steps', () => {
    const store = useDiagramStore.getState();
    store.commitTypedStepsDsl(B);
    vi.advanceTimersByTime(1100);
    store.commitTypedStepsDsl(C);

    useDiagramStore.getState().undo();
    expect(useDiagramStore.getState().dslText).toBe(B);
    useDiagramStore.getState().undo();
    expect(useDiagramStore.getState().dslText).toBe(A);
  });

  it('a source or canvas write between typed edits splits the steps', () => {
    const store = useDiagramStore.getState();
    store.commitTypedStepsDsl(B);
    // A canvas tweak (drag, rename) writes through setDslText with history.
    store.setDslText(C);
    store.commitTypedStepsDsl('diagram: flow\ntitle: D\nOne -> Two');

    useDiagramStore.getState().undo();
    expect(useDiagramStore.getState().dslText).toBe(C);
    useDiagramStore.getState().undo();
    expect(useDiagramStore.getState().dslText).toBe(B);
  });

  it('undo ends the coalesce chain so the next typed edit is a new step', () => {
    const store = useDiagramStore.getState();
    store.commitTypedStepsDsl(B);
    useDiagramStore.getState().undo();
    store.commitTypedStepsDsl(C);

    useDiagramStore.getState().undo();
    expect(useDiagramStore.getState().dslText).toBe(A);
  });

  it('a change that returns to the previous snapshot retracts the step', () => {
    const store = useDiagramStore.getState();
    store.setDslText(B);
    // Monaco's native text undo lands back on the prior snapshot.
    store.setDslText(A);
    const state = useDiagramStore.getState();
    expect(state.dslText).toBe(A);
    expect(state.canUndo()).toBe(false);
    expect(state.canRedo()).toBe(true);

    state.redo();
    expect(useDiagramStore.getState().dslText).toBe(B);
  });
});
