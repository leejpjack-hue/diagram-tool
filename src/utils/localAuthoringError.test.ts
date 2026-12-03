import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LOCAL_AUTHORING_ERROR_LEAD,
  clearLocalAuthoringError,
  isLocalAuthoringError,
  localAuthoringError,
  localAuthoringSourceError,
  readLocalAuthoringError,
  rememberLocalAuthoringError,
} from './localAuthoringError';

const fixturePath = join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/authoring/failed-local-source.board.json');

afterEach(() => {
  clearLocalAuthoringError();
});

describe('local authoring error', () => {
  it('keeps a local parser error and does not offer a cloud retry', () => {
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
      board: { mode: 'architecture'; source: { text: string } };
    };
    const message = localAuthoringSourceError(fixture.board.source.text, fixture.board.mode);
    expect(message).toMatch(new RegExp(`^${LOCAL_AUTHORING_ERROR_LEAD}`));
    expect(message).toMatch(/Expected/i);
    expect(message).not.toMatch(/cloud|retry|remote agent/i);
    expect(isLocalAuthoringError(message ?? '')).toBe(true);
    expect(localAuthoringError(message ?? '')).toBe(message);
  });

  it('remembers the failure for Home and clears it after a later success', () => {
    const message = rememberLocalAuthoringError('Skill unavailable.');
    expect(readLocalAuthoringError()).toBe(`${LOCAL_AUTHORING_ERROR_LEAD} Skill unavailable.`);
    expect(message).toBe(readLocalAuthoringError());
    clearLocalAuthoringError();
    expect(readLocalAuthoringError()).toBeNull();
  });

  it('treats an empty skill source as a local failure', () => {
    expect(localAuthoringSourceError('   ', 'flow')).toBe(
      `${LOCAL_AUTHORING_ERROR_LEAD} The source is empty.`,
    );
    expect(localAuthoringSourceError('diagram: flow\ntitle: Intake\nstart FNOL\nend FNOL\n', 'flow')).toBeNull();
  });
});
