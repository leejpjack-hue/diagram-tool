import { describe, expect, it } from 'vitest';
import { parseDelayImpactVisualization } from './delayImpactUtils';

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    enabled: true,
    timestamp: Date.now(),
    result: {
      affectedTasks: [
        {
          task: { id: 't1', name: 'Build' },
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
    ...overrides,
  };
}

describe('parseDelayImpactVisualization', () => {
  it('parses a valid DelayImpactPanel payload and revives Date fields', () => {
    const parsed = parseDelayImpactVisualization(JSON.stringify(validPayload()));
    expect(parsed).not.toBeNull();
    expect(parsed?.enabled).toBe(true);
    expect(parsed?.result.projectDelay).toBe(3);
    expect(parsed?.result.criticalPathImpacted).toBe(true);
    expect(parsed?.result.riskLevel).toBe('high');
    expect(parsed?.result.riskScore).toBe(80);
    expect(parsed?.result.affectedTasks[0].originalStart).toBeInstanceOf(Date);
    expect(parsed?.result.affectedTasks[0].newStart).toBeInstanceOf(Date);
    expect(parsed?.result.affectedTasks[0].task.id).toBe('t1');
  });

  it('rejects empty, malformed, non-object, and oversized payloads', () => {
    expect(parseDelayImpactVisualization(null)).toBeNull();
    expect(parseDelayImpactVisualization('')).toBeNull();
    expect(parseDelayImpactVisualization('{')).toBeNull();
    expect(parseDelayImpactVisualization('[]')).toBeNull();
    expect(parseDelayImpactVisualization('"hello"')).toBeNull();
    expect(parseDelayImpactVisualization('x'.repeat(600 * 1024))).toBeNull();
  });

  it('rejects invalid top-level result shapes and enum values', () => {
    expect(parseDelayImpactVisualization(JSON.stringify(validPayload({ enabled: 'yes' })))).toBeNull();
    expect(parseDelayImpactVisualization(JSON.stringify({ enabled: true }))).toBeNull();
    expect(parseDelayImpactVisualization(JSON.stringify(validPayload({ result: [] })))).toBeNull();
    expect(
      parseDelayImpactVisualization(
        JSON.stringify({
          enabled: true,
          result: {
            affectedTasks: [],
            projectDelay: '3',
            criticalPathImpacted: false,
            riskLevel: 'low',
            riskScore: 10,
          },
        }),
      ),
    ).toBeNull();
    expect(
      parseDelayImpactVisualization(
        JSON.stringify({
          enabled: true,
          result: {
            affectedTasks: [],
            projectDelay: 1,
            criticalPathImpacted: false,
            riskLevel: 'extreme',
            riskScore: 10,
          },
        }),
      ),
    ).toBeNull();
  });

  it('rejects malformed affectedTasks items (empty task id, invalid dates, bad impactLevel)', () => {
    expect(
      parseDelayImpactVisualization(
        JSON.stringify({
          enabled: true,
          result: {
            affectedTasks: [
              {
                task: { id: '' },
                originalStart: '2026-08-01',
                newStart: '2026-08-04',
                delayDays: 3,
                impactLevel: 'direct',
              },
            ],
            projectDelay: 3,
            criticalPathImpacted: false,
            riskLevel: 'low',
            riskScore: 10,
          },
        }),
      ),
    ).toBeNull();

    expect(
      parseDelayImpactVisualization(
        JSON.stringify({
          enabled: true,
          result: {
            affectedTasks: [
              {
                task: { id: 't1' },
                originalStart: 'not-a-date',
                newStart: '2026-08-04',
                delayDays: 1,
                impactLevel: 'direct',
              },
            ],
            projectDelay: 1,
            criticalPathImpacted: false,
            riskLevel: 'low',
            riskScore: 10,
          },
        }),
      ),
    ).toBeNull();

    expect(
      parseDelayImpactVisualization(
        JSON.stringify({
          enabled: true,
          result: {
            affectedTasks: [
              {
                task: { id: 't1' },
                originalStart: '2026-08-01',
                newStart: '2026-08-04',
                delayDays: 1,
                impactLevel: 'critical',
              },
            ],
            projectDelay: 1,
            criticalPathImpacted: false,
            riskLevel: 'low',
            riskScore: 10,
          },
        }),
      ),
    ).toBeNull();
  });
});
