/**
 * Delay Impact Prediction Utilities
 * 
 * Calculate how task delays propagate through the project
 */

import type { GanttTask, Dependency } from './types';

export interface DelayImpactResult {
  affectedTasks: AffectedTask[];
  projectDelay: number;
  criticalPathImpacted: boolean;
  riskLevel: 'low' | 'medium' | 'high';
  riskScore: number;
}

export interface AffectedTask {
  task: GanttTask;
  originalStart: Date;
  newStart: Date;
  delayDays: number;
  impactLevel: 'none' | 'indirect' | 'direct';
}

/**
 * Calculate the impact of a task delay
 */
export function calculateDelayImpact(
  delayedTaskId: string,
  delayDays: number,
  tasks: GanttTask[],
  dependencies: Dependency[]
): DelayImpactResult {
  // Find the delayed task
  const delayedTask = tasks.find(t => t.id === delayedTaskId);
  if (!delayedTask) {
    throw new Error(`Task ${delayedTaskId} not found`);
  }

  // Build dependency graph
  const graph = buildDependencyGraph(tasks, dependencies);
  
  // Calculate affected tasks using BFS
  const affectedTasks = calculateAffectedTasks(
    delayedTask,
    delayDays,
    graph,
    tasks
  );

  // Calculate project delay
  const projectDelay = calculateProjectDelay(affectedTasks);

  // Check if critical path is impacted
  const criticalPathImpacted = checkCriticalPathImpact(affectedTasks);

  // Calculate risk score
  const riskScore = calculateRiskScore(delayDays, affectedTasks, criticalPathImpacted);

  // Determine risk level
  const riskLevel = getRiskLevel(riskScore);

  return {
    affectedTasks,
    projectDelay,
    criticalPathImpacted,
    riskLevel,
    riskScore,
  };
}

/**
 * Build a dependency graph
 */
function buildDependencyGraph(
  tasks: GanttTask[],
  dependencies: Dependency[]
): Map<string, { predecessors: string[]; successors: string[] }> {
  const graph = new Map<string, { predecessors: string[]; successors: string[] }>();

  // Initialize graph
  tasks.forEach(task => {
    graph.set(task.id, { predecessors: [], successors: [] });
  });

  // Add dependencies
  dependencies.forEach(dep => {
    const predecessor = graph.get(dep.predecessorId);
    const successor = graph.get(dep.successorId);
    
    if (predecessor && successor) {
      predecessor.successors.push(dep.successorId);
      successor.predecessors.push(dep.predecessorId);
    }
  });

  return graph;
}

/**
 * Calculate affected tasks using BFS
 */
function calculateAffectedTasks(
  delayedTask: GanttTask,
  delayDays: number,
  graph: Map<string, { predecessors: string[]; successors: string[] }>,
  tasks: GanttTask[]
): AffectedTask[] {
  const affected: AffectedTask[] = [];
  const visited = new Set<string>();
  const queue: { taskId: string; delay: number }[] = [];

  // Start with the delayed task
  queue.push({ taskId: delayedTask.id, delay: delayDays });

  while (queue.length > 0) {
    const { taskId, delay } = queue.shift()!;

    if (visited.has(taskId)) continue;
    visited.add(taskId);

    const task = tasks.find(t => t.id === taskId);
    if (!task) continue;

    // Calculate new start date
    const originalStart = new Date(task.startDate);
    const newStart = new Date(originalStart);
    newStart.setDate(newStart.getDate() + delay);

    // Determine impact level
    let impactLevel: 'none' | 'indirect' | 'direct' = 'none';
    if (delay > 0) {
      impactLevel = taskId === delayedTask.id ? 'direct' : 'indirect';
    }

    // Add to affected tasks
    affected.push({
      task,
      originalStart,
      newStart,
      delayDays: delay,
      impactLevel,
    });

    // Propagate to successors
    const node = graph.get(taskId);
    if (node) {
      node.successors.forEach(successorId => {
        if (!visited.has(successorId)) {
          queue.push({ taskId: successorId, delay });
        }
      });
    }
  }

  return affected;
}

/**
 * Calculate total project delay
 */
function calculateProjectDelay(
  affectedTasks: AffectedTask[]
): number {
  if (affectedTasks.length === 0) return 0;

  // Find the latest end date in affected tasks
  const maxDelay = Math.max(...affectedTasks.map(t => t.delayDays));
  
  return maxDelay;
}

/**
 * Check if critical path is impacted
 */
function checkCriticalPathImpact(affectedTasks: AffectedTask[]): boolean {
  // For now, assume all affected tasks could be on critical path
  // In a full implementation, we'd check against actual critical path
  return affectedTasks.some(t => t.delayDays > 0);
}

/**
 * Calculate risk score (0-100)
 */
function calculateRiskScore(
  delayDays: number,
  affectedTasks: AffectedTask[],
  criticalPathImpacted: boolean
): number {
  let score = 0;

  // Base score from delay days
  score += Math.min(delayDays * 5, 30); // Max 30 points

  // Score from number of affected tasks
  const impactedCount = affectedTasks.filter(t => t.delayDays > 0).length;
  score += Math.min(impactedCount * 10, 40); // Max 40 points

  // Critical path impact
  if (criticalPathImpacted) {
    score += 30; // Max 30 points
  }

  return Math.min(score, 100);
}

/**
 * Get risk level from score
 */
function getRiskLevel(score: number): 'low' | 'medium' | 'high' {
  if (score < 30) return 'low';
  if (score < 70) return 'medium';
  return 'high';
}

/**
 * Format delay for display
 */
export function formatDelay(days: number): string {
  if (days === 0) return 'No delay';
  if (days === 1) return '+1 day';
  return `+${days} days`;
}

/**
 * Get impact color
 */
export function getImpactColor(level: 'none' | 'indirect' | 'direct'): string {
  switch (level) {
    case 'direct':
      return '#ef4444'; // red
    case 'indirect':
      return '#f59e0b'; // yellow
    case 'none':
    default:
      return '#10b981'; // green
  }
}

/**
 * Get risk level color
 */
export function getRiskLevelColor(level: 'low' | 'medium' | 'high'): string {
  switch (level) {
    case 'high':
      return '#ef4444'; // red
    case 'medium':
      return '#f59e0b'; // yellow
    case 'low':
    default:
      return '#10b981'; // green
  }
}

export interface StoredDelayImpactVisualization {
  enabled: boolean;
  result: DelayImpactResult;
}

const VALID_RISK_LEVELS = new Set(['low', 'medium', 'high']);
const VALID_IMPACT_LEVELS = new Set(['none', 'indirect', 'direct']);
const MAX_VISUALIZATION_STORAGE_CHARS = 512 * 1024;
const MAX_DELAY_DAYS = 36500;

function toValidDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Strictly validate delay-impact visualization JSON loaded from localStorage.
 * Returns null rather than throwing or propagating malformed objects into render.
 */
export function parseDelayImpactVisualization(
  raw: string | null,
): StoredDelayImpactVisualization | null {
  if (!raw || raw.length > MAX_VISUALIZATION_STORAGE_CHARS) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.enabled !== 'boolean') return null;
  if (!record.result || typeof record.result !== 'object' || Array.isArray(record.result)) return null;

  const result = record.result as Record<string, unknown>;
  if (
    !Array.isArray(result.affectedTasks) ||
    typeof result.projectDelay !== 'number' ||
    !Number.isFinite(result.projectDelay) ||
    Math.abs(result.projectDelay) > MAX_DELAY_DAYS ||
    typeof result.criticalPathImpacted !== 'boolean' ||
    typeof result.riskLevel !== 'string' ||
    !VALID_RISK_LEVELS.has(result.riskLevel) ||
    typeof result.riskScore !== 'number' ||
    !Number.isFinite(result.riskScore) ||
    result.riskScore < 0 ||
    result.riskScore > 100
  ) {
    return null;
  }

  const affectedTasks: AffectedTask[] = [];
  for (const item of result.affectedTasks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const entry = item as Record<string, unknown>;
    if (!entry.task || typeof entry.task !== 'object' || Array.isArray(entry.task)) return null;
    const task = entry.task as Record<string, unknown>;
    const originalStart = toValidDate(entry.originalStart);
    const newStart = toValidDate(entry.newStart);
    if (
      typeof task.id !== 'string' ||
      !task.id ||
      !originalStart ||
      !newStart ||
      typeof entry.delayDays !== 'number' ||
      !Number.isFinite(entry.delayDays) ||
      Math.abs(entry.delayDays) > MAX_DELAY_DAYS ||
      typeof entry.impactLevel !== 'string' ||
      !VALID_IMPACT_LEVELS.has(entry.impactLevel)
    ) {
      return null;
    }
    const cleanTask: GanttTask = {
      id: task.id,
      name: typeof task.name === 'string' ? task.name : task.id,
      startDate: toValidDate(task.startDate) ?? originalStart,
      endDate: toValidDate(task.endDate) ?? newStart,
      progress: typeof task.progress === 'number' && Number.isFinite(task.progress) ? task.progress : 0,
      dependencies: Array.isArray(task.dependencies)
        ? task.dependencies.filter((dep): dep is string => typeof dep === 'string')
        : [],
    };
    affectedTasks.push({
      task: cleanTask,
      originalStart,
      newStart,
      delayDays: entry.delayDays,
      impactLevel: entry.impactLevel as AffectedTask['impactLevel'],
    });
  }

  return {
    enabled: record.enabled,
    result: {
      affectedTasks,
      projectDelay: result.projectDelay,
      criticalPathImpacted: result.criticalPathImpacted,
      riskLevel: result.riskLevel as DelayImpactResult['riskLevel'],
      riskScore: result.riskScore,
    },
  };
}
