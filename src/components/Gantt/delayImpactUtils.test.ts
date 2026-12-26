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
  it('parses a valid DelayImpactPanel payload, revives Date fields, and strips unknown task properties', () => {
    const raw = JSON.stringify({
      ...validPayload(),
      result: {
        ...validPayload().result,
        affectedTasks: [
          {
            task: {
              id: 't1',
              name: 'Build',
              startDate: '2026-08-01T00:00:00.000Z',
              endDate: '2026-08-06T00:00:00.000Z',
              progress: 40,
              dependencies: ['t0', 123],
              unexpectedExtra: 'should-not-pass-through',
            },
            originalStart: '2026-08-01T00:00:00.000Z',
            newStart: '2026-08-04T00:00:00.000Z',
            delayDays: 3,
            impactLevel: 'direct',
          },
        ],
      },
    });
    const parsed = parseDelayImpactVisualization(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.enabled).toBe(true);
    expect(parsed?.result.projectDelay).toBe(3);
    expect(parsed?.result.criticalPathImpacted).toBe(true);
    expect(parsed?.result.riskLevel).toBe('high');
    expect(parsed?.result.riskScore).toBe(80);
    const affected = parsed?.result.affectedTasks[0];
    expect(affected?.originalStart).toBeInstanceOf(Date);
    expect(affected?.newStart).toBeInstanceOf(Date);
    expect(affected?.task.id).toBe('t1');
    expect(affected?.task.startDate).toBeInstanceOf(Date);
    expect(affected?.task.endDate).toBeInstanceOf(Date);
    expect(affected?.task.dependencies).toEqual(['t0']);
    expect(affected?.task).not.toHaveProperty('unexpectedExtra');
  });

  it('rejects out-of-range delayDays, projectDelay, and riskScore values', () => {
    expect(
      parseDelayImpactVisualization(
        JSON.stringify({
          enabled: true,
          result: { ...validPayload().result, projectDelay: 999999 },
        }),
      ),
    ).toBeNull();
    expect(
      parseDelayImpactVisualization(
        JSON.stringify({
          enabled: true,
          result: { ...validPayload().result, riskScore: 150 },
        }),
      ),
    ).toBeNull();
    expect(
      parseDelayImpactVisualization(
        JSON.stringify({
          enabled: true,
          result: {
            ...validPayload().result,
            affectedTasks: [
              { ...validPayload().result.affectedTasks[0], delayDays: 999999 },
            ],
          },
        }),
      ),
    ).toBeNull();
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
