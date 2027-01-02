import { describe, expect, it } from 'vitest';
import { applyTemplate, softwareDevelopmentTemplate } from '../../data/ganttTemplates';
import { mermaidGanttToDSL } from '../../parser/mermaidGantt';
import { TEMPLATES } from '../TemplatePicker/templates';
import { csvToDSL } from '../../utils/csvToDiagram';
import { calculateCriticalPath } from './criticalPath';
import { generateGanttDSL, reconcileBarEdit } from './ganttGenerator';
import { parseGanttDSL, parseGanttSource } from './ganttParser';
import { calculateResourceAllocations, getWorkloadDistribution } from './resourceUtils';
import { barFinishIso } from './workCalendar';

function iso(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function taskByName(text: string, name: string) {
  const result = parseGanttSource(text);
  expect(result.error).toBeNull();
  const task = result.project?.tasks.find(item => item.name === name);
  expect(task).toBeTruthy();
  return { result, task: task! };
}

const SAMPLE = `diagram: gantt
title: Source Sync
start: 2026-03-01

task Planning {
  start: 2026-03-01
  end: 2026-03-05
  progress: 40
  color: #3b82f6
}

task Build {
  start: 2026-03-06
  end: 2026-03-12
  depends: Planning
  progress: 0
  color: #10b981
}`;

describe('parseGanttSource', () => {
  it('parses tasks, dates, dependencies, and progress', () => {
    const result = parseGanttSource(SAMPLE);
    expect(result.error).toBeNull();
    expect(result.warnings).toEqual([]);
    expect(result.project?.tasks.map(task => task.name)).toEqual(['Planning', 'Build']);
    expect(result.project?.dependencies).toHaveLength(1);
    expect(result.project?.tasks[0].progress).toBe(40);
    expect(iso(result.project!.tasks[0].startDate)).toBe('2026-03-01');
    expect(iso(result.project!.tasks[0].endDate)).toBe('2026-03-05');
    expect(iso(result.project!.tasks[1].startDate)).toBe('2026-03-06');
    expect(iso(result.project!.tasks[1].endDate)).toBe('2026-03-12');
  });

  it('keeps parseGanttDSL available for board-format callers', () => {
    const project = parseGanttDSL(SAMPLE);
    expect(project?.tasks).toHaveLength(2);
  });

  it('rejects an unclosed task block', () => {
    const result = parseGanttSource(`diagram: gantt
title: Broken
task Planning {
  start: 2026-03-01
`);
    expect(result.project).toBeNull();
    expect(result.error).toMatch(/Expected \}/);
  });

  it('rejects an invalid date', () => {
    const result = parseGanttSource(`diagram: gantt
task Planning {
  start: not-a-date
  end: 2026-03-05
}`);
    expect(result.project).toBeNull();
    expect(result.error).toMatch(/Invalid start date/i);
  });

  it('round-trips through the generator used by canvas writeback', () => {
    const parsed = parseGanttSource(SAMPLE);
    expect(parsed.project).toBeTruthy();
    const dsl = generateGanttDSL(
      parsed.project!.tasks,
      parsed.project!.dependencies,
      parsed.project!.title,
    );
    const again = parseGanttSource(dsl);
    expect(again.error).toBeNull();
    expect(again.project?.tasks.map(task => task.name)).toEqual(['Planning', 'Build']);
    expect(again.project?.dependencies).toHaveLength(1);
  });
});

describe('duration and after', () => {
  const header = `diagram: gantt
title: Rollout
start: 2026-03-01`;

  it('reads a duration in days and weeks from the project start', () => {
    const days = taskByName(`${header}
task Design {
  duration: 5d
}`, 'Design');
    expect(iso(days.task.startDate)).toBe('2026-03-01');
    expect(iso(days.task.endDate)).toBe('2026-03-06');

    const weeks = taskByName(`${header}
task Research {
  duration: 2w
}`, 'Research');
    expect(iso(weeks.task.startDate)).toBe('2026-03-01');
    expect(iso(weeks.task.endDate)).toBe('2026-03-15');
  });

  it('schedules an after chain of 3', () => {
    const result = parseGanttSource(`${header}
task Design {
  duration: 1d
}
task Build {
  duration: 1d
  after: Design
}
task Launch {
  duration: 1d
  after: Build
}`);
    expect(result.error).toBeNull();
    const byName = new Map(result.project!.tasks.map(task => [task.name, task]));
    expect(iso(byName.get('Design')!.startDate)).toBe('2026-03-01');
    expect(iso(byName.get('Design')!.endDate)).toBe('2026-03-02');
    expect(iso(byName.get('Build')!.startDate)).toBe('2026-03-03');
    expect(iso(byName.get('Build')!.endDate)).toBe('2026-03-04');
    expect(iso(byName.get('Launch')!.startDate)).toBe('2026-03-05');
    expect(iso(byName.get('Launch')!.endDate)).toBe('2026-03-06');
    expect(result.project!.dependencies).toHaveLength(2);
  });

  it('starts the day after the later of two predecessors', () => {
    const result = parseGanttSource(`${header}
task Design {
  duration: 2d
}
task Research {
  duration: 4d
}
task Build {
  duration: 1d
  after: Design, Research
}`);
    expect(result.error).toBeNull();
    const build = result.project!.tasks.find(task => task.name === 'Build')!;
    expect(iso(build.startDate)).toBe('2026-03-06');
    expect(iso(build.endDate)).toBe('2026-03-07');
    expect(result.project!.dependencies).toHaveLength(2);
    expect(result.project!.dependencies.every(dep => dep.type === 'FS' && dep.lag === 0)).toBe(true);
  });

  it('lets an explicit start beat after', () => {
    const { task, result } = taskByName(`${header}
task Design {
  start: 2026-03-01
  end: 2026-03-04
}
task Build {
  start: 2026-03-02
  duration: 2d
  after: Design
}`, 'Build');
    expect(iso(task.startDate)).toBe('2026-03-02');
    expect(iso(task.endDate)).toBe('2026-03-04');
    expect(result.project!.dependencies).toHaveLength(1);
  });

  it('lets an explicit end beat duration', () => {
    const { task } = taskByName(`${header}
task Design {
  start: 2026-03-01
  end: 2026-03-10
  duration: 2d
}`, 'Design');
    expect(iso(task.startDate)).toBe('2026-03-01');
    expect(iso(task.endDate)).toBe('2026-03-10');
  });

  it('places a milestone on the predecessor end day', () => {
    const { task } = taskByName(`${header}
task Build {
  duration: 5d
}
task Launch {
  milestone: true
  after: Build
}`, 'Launch');
    expect(iso(task.startDate)).toBe('2026-03-06');
    expect(iso(task.endDate)).toBe('2026-03-06');
    expect(task.milestone).toBe(true);
  });

  it('reports a cycle and does not return a plan', () => {
    const result = parseGanttSource(`${header}
task Design {
  duration: 1d
  after: Build
}
task Build {
  duration: 1d
  after: Design
}`);
    expect(result.project).toBeNull();
    expect(result.error).toMatch(/Circular dependency: Design → Build → Design/);
  });

  it('warns with the line number when after names an unknown task', () => {
    const dsl = `${header}

task Design {
  duration: 3d
  after: Nobody
}`;
    const result = parseGanttSource(dsl);
    expect(result.error).toBeNull();
    expect(result.project?.tasks).toHaveLength(1);
    expect(iso(result.project!.tasks[0].startDate)).toBe('2026-03-01');
    expect(result.warnings).toEqual(['Unknown task "Nobody" in after: at line 7.']);
    expect(result.project!.dependencies).toHaveLength(0);
  });

  it('keeps mermaid after and duration links through a round trip', () => {
    const dsl = mermaidGanttToDSL(`gantt
title Sprint Plan
dateFormat YYYY-MM-DD
section Build
Design :a1, 2026-08-01, 4d
Implement :after a1, 5d`);
    expect(dsl).toContain('duration: 4d');
    expect(dsl).toContain('duration: 5d');
    expect(dsl).toContain('after: Design');
    expect(dsl).not.toMatch(/task Implement \{[^}]*end:/);
    const parsed = parseGanttSource(dsl);
    expect(parsed.error).toBeNull();
    expect(parsed.warnings).toEqual([]);
    const design = parsed.project!.tasks.find(task => task.name === 'Design')!;
    const implement = parsed.project!.tasks.find(task => task.name === 'Implement')!;
    expect(iso(design.startDate)).toBe('2026-08-01');
    expect(iso(design.endDate)).toBe('2026-08-05');
    expect(iso(implement.startDate)).toBe('2026-08-06');
    expect(iso(implement.endDate)).toBe('2026-08-11');
    expect(parsed.project!.dependencies).toEqual([
      expect.objectContaining({ predecessorId: design.id, successorId: implement.id, type: 'FS', lag: 0 }),
    ]);
  });

  it('writes start: when an after task is dragged and duration: when it is resized', () => {
    const parsed = parseGanttSource(`${header}
task Design {
  duration: 3d
}
task Build {
  duration: 5d
  after: Design
}`);
    const design = parsed.project!.tasks.find(task => task.name === 'Design')!;
    const build = parsed.project!.tasks.find(task => task.name === 'Build')!;
    const day = 86_400_000;
    const moved = reconcileBarEdit(build, {
      startDate: new Date(build.startDate.getTime() + 2 * day),
      endDate: new Date(build.endDate.getTime() + 2 * day),
    });
    expect(moved.sourceSchedule?.explicitStart).toBe(true);
    expect(moved.sourceSchedule?.after).toEqual(['Design']);
    const movedDsl = generateGanttDSL(
      [design, { ...build, ...moved }],
      parsed.project!.dependencies,
      'Rollout',
    );
    expect(movedDsl).toMatch(/task Build \{\s*start: 2026-03-07/);
    expect(movedDsl).toContain('after: Design');
    expect(movedDsl).toContain('duration: 5d');
    expect(movedDsl).not.toMatch(/task Build \{[^}]*depends:/);

    const resized = reconcileBarEdit(build, {
      endDate: new Date(build.endDate.getTime() + 2 * day),
    });
    expect(resized.sourceSchedule?.explicitEnd).toBe(false);
    expect(resized.sourceSchedule?.explicitStart).toBe(false);
    expect(resized.sourceSchedule?.durationDays).toBe(7);
    const resizedDsl = generateGanttDSL(
      [design, { ...build, ...resized, endDate: new Date(build.endDate.getTime() + 2 * day) }],
      parsed.project!.dependencies,
      'Rollout',
    );
    expect(resizedDsl).toMatch(/task Build \{[^}]*duration: 7d/);
    expect(resizedDsl).toContain('after: Design');
    expect(resizedDsl).not.toMatch(/task Build \{[^}]*end:/);
  });
});

describe('existing Gantt templates and task templates', () => {
  it('parses every dashboard Gantt template', () => {
    const ganttTemplates = TEMPLATES.filter(template => template.mode === 'gantt');
    expect(ganttTemplates.length).toBeGreaterThan(0);
    for (const template of ganttTemplates) {
      const result = parseGanttSource(template.dsl);
      expect(result.error, template.id).toBeNull();
      expect(result.project?.tasks.length, template.id).toBeGreaterThan(0);
    }
  });

  it('still applies in-app Gantt task templates', () => {
    const { tasks, dependencies } = applyTemplate(softwareDevelopmentTemplate);
    expect(tasks.length).toBeGreaterThan(0);
    expect(dependencies.length).toBeGreaterThan(0);
    expect(tasks.some(task => task.name === 'Project Planning')).toBe(true);
  });

  it('leaves architecture CSV import on its existing path', () => {
    const dsl = csvToDSL([
      { source_service: 'Gateway', target_service: 'Orders', protocol: 'http' },
    ], 'APM Import');
    expect(dsl).toMatch(/diagram:\s*architecture/);
    expect(dsl).toContain('service Gateway');
    expect(dsl).toContain('Orders');
  });
});

describe('working days', () => {
  // 2026-03-06 is a Friday. Duration is exclusive, so the bar's last day is the day before data-end.
  const friday = `diagram: gantt
title: Working days
start: 2026-03-06
workdays: on

task Build {
  start: 2026-03-06
  duration: 5d
  assignee: Ada
}`;

  it('counts 5d from Friday as Thursday', () => {
    const { task, result } = taskByName(friday, 'Build');
    expect(barFinishIso(task.startDate, task.endDate)).toBe('2026-03-12');
    expect(iso(task.endDate)).toBe('2026-03-13');
    expect(result.project?.calendar?.enabled).toBe(true);
    expect(result.project?.calendar?.weekend).toBe('sat-sun');

    const withCalendar = calculateCriticalPath(
      result.project!.tasks,
      result.project!.dependencies,
      result.project!.startDate,
      result.project!.calendar,
    );
    const calendarDays = calculateCriticalPath(
      result.project!.tasks,
      result.project!.dependencies,
      result.project!.startDate,
    );
    expect(withCalendar.duration).toBe(5);
    expect(calendarDays.duration).toBe(7);

    const working = calculateResourceAllocations(result.project!.tasks, result.project!.calendar);
    const plain = calculateResourceAllocations(result.project!.tasks);
    expect(working[0].totalDays).toBe(5);
    expect(plain[0].totalDays).toBe(7);
  });

  it('skips a holiday inside a task', () => {
    const dsl = `diagram: gantt
title: Holiday
start: 2026-03-09
workdays: on
holidays: 2026-03-10
holidays: 2026-03-11

task Build {
  start: 2026-03-09
  duration: 3d
  assignee: Ada
}`;
    const { task, result } = taskByName(dsl, 'Build');
    expect(result.project?.calendar?.holidays).toEqual(['2026-03-10', '2026-03-11']);
    // Mon 9, Tue 10 holiday, Wed 11 holiday, Thu 12, Fri 13. Exclusive end Sat 14.
    expect(barFinishIso(task.startDate, task.endDate)).toBe('2026-03-13');
    expect(iso(task.endDate)).toBe('2026-03-14');
    const load = getWorkloadDistribution(
      result.project!.tasks,
      'Ada',
      task.startDate,
      task.endDate,
      result.project!.calendar,
    );
    const byDay = new Map(load.map(day => [iso(day.date), day.load]));
    expect(byDay.get('2026-03-10')).toBe(0);
    expect(byDay.get('2026-03-11')).toBe(0);
    expect(byDay.get('2026-03-09')).toBe(1);
    expect(byDay.get('2026-03-12')).toBe(1);
  });

  it('treats fri-sat as the weekend', () => {
    const { task } = taskByName(`diagram: gantt
title: Fri Sat
start: 2026-03-04
workdays: on
weekend: fri-sat

task Build {
  start: 2026-03-04
  duration: 3d
}`, 'Build');
    // Wed 4, Thu 5, Sun 8. Exclusive end Mon 9.
    expect(barFinishIso(task.startDate, task.endDate)).toBe('2026-03-08');
    expect(iso(task.endDate)).toBe('2026-03-09');
  });

  it('moves after across a weekend to the next working day', () => {
    const result = parseGanttSource(`diagram: gantt
title: After
start: 2026-03-06
workdays: on

task Design {
  start: 2026-03-06
  duration: 1d
}
task Build {
  duration: 1d
  after: Design
}`);
    expect(result.error).toBeNull();
    const build = result.project!.tasks.find(task => task.name === 'Build')!;
    expect(iso(build.startDate)).toBe('2026-03-09');
    expect(barFinishIso(build.startDate, build.endDate)).toBe('2026-03-09');
    expect(result.project!.dependencies).toHaveLength(1);
  });

  it('keeps workdays off as calendar days', () => {
    const off = friday.replace('workdays: on', 'workdays: off');
    const omitted = friday.replace('workdays: on\n', '');
    const offTask = taskByName(off, 'Build').task;
    const omittedTask = taskByName(omitted, 'Build').task;
    expect(barFinishIso(offTask.startDate, offTask.endDate)).toBe('2026-03-10');
    expect(iso(offTask.endDate)).toBe('2026-03-11');
    expect(iso(omittedTask.endDate)).toBe(iso(offTask.endDate));
    expect(iso(omittedTask.startDate)).toBe('2026-03-06');
  });

  it('snaps a computed start off a non-working day and keeps an explicit start', () => {
    const snapped = taskByName(`diagram: gantt
title: Snap
start: 2026-03-07
workdays: on

task Build {
  duration: 1d
}`, 'Build');
    expect(iso(snapped.task.startDate)).toBe('2026-03-09');

    const explicit = taskByName(`diagram: gantt
title: Stay
start: 2026-03-07
workdays: on

task Build {
  start: 2026-03-07
  end: 2026-03-08
}`, 'Build');
    expect(iso(explicit.task.startDate)).toBe('2026-03-07');
    expect(iso(explicit.task.endDate)).toBe('2026-03-08');
  });

  it('omits default calendar keys when writing the source', () => {
    const plain = parseGanttSource(`diagram: gantt
title: Plain
start: 2026-03-01

task Build {
  start: 2026-03-01
  end: 2026-03-05
}`);
    const written = generateGanttDSL(
      plain.project!.tasks,
      plain.project!.dependencies,
      plain.project!.title,
      plain.project!.calendar,
    );
    expect(written).not.toContain('workdays:');
    expect(written).not.toContain('weekend:');
    expect(written).not.toContain('holidays:');

    const scheduled = parseGanttSource(`diagram: gantt
title: On
start: 2026-03-06
workdays: on
weekend: fri-sat
holidays: 2026-12-25, 2026-12-26

task Build {
  start: 2026-03-04
  duration: 3d
}`);
    const again = generateGanttDSL(
      scheduled.project!.tasks,
      scheduled.project!.dependencies,
      scheduled.project!.title,
      scheduled.project!.calendar,
    );
    expect(again).toContain('workdays: on');
    expect(again).toContain('weekend: fri-sat');
    expect(again).toContain('holidays: 2026-12-25, 2026-12-26');
    expect(again).not.toContain('workdays: off');
  });

  it('rejects a bad workdays value and keeps the message on the line', () => {
    const result = parseGanttSource(`diagram: gantt
title: Bad
workdays: sometimes
task Build {
  duration: 1d
}`);
    expect(result.project).toBeNull();
    expect(result.error).toMatch(/Invalid workdays at line 3/);
  });
});

describe('Gantt DSL security guards', () => {
  it('blocks prototype-pollution keys in custom assignments and brace objects', () => {
    const result = parseGanttSource(`diagram: gantt
title: Custom Guard
start: 2026-03-01

task AssignTask {
  start: 2026-03-01
  end: 2026-03-03
  custom: __proto__=polluted, constructor=evil, prototype=bad, role=ai
}

task BraceTask {
  start: 2026-03-02
  end: 2026-03-04
  custom: { __proto__: polluted, constructor: evil, prototype: bad, priority: high }
}`);
    expect(result.error).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const assignTask = result.project!.tasks.find(t => t.name === 'AssignTask')!;
    expect(Object.getPrototypeOf(assignTask.customFields)).toBeNull();
    expect(assignTask.customFields).toEqual(Object.assign(Object.create(null), { role: 'ai' }));
    expect(Object.keys(assignTask.customFields!)).toEqual(['role']);

    const braceTask = result.project!.tasks.find(t => t.name === 'BraceTask')!;
    expect(Object.getPrototypeOf(braceTask.customFields)).toBeNull();
    expect(braceTask.customFields).toEqual(Object.assign(Object.create(null), { priority: 'high' }));
    expect(Object.keys(braceTask.customFields!)).toEqual(['priority']);
  });

  it('accepts safe hex task colors and drops unsafe CSS color strings', () => {
    const result = parseGanttSource(`diagram: gantt
title: Color Guard
start: 2026-03-01

task SafeTask {
  start: 2026-03-01
  end: 2026-03-03
  color: #3b82f6
}

task UnsafeTask {
  start: 2026-03-02
  end: 2026-03-04
  color: url(https://evil.example/track.png)
}`);
    expect(result.error).toBeNull();
    expect(result.project!.tasks.find(t => t.name === 'SafeTask')?.color).toBe('#3b82f6');
    expect(result.project!.tasks.find(t => t.name === 'UnsafeTask')?.color).toBeUndefined();
  });
});
