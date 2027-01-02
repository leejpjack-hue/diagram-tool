import { useGanttStore } from './ganttStore';
import { calculateResourceAllocations } from './resourceUtils';
import type { ResourceAllocation } from './types';
import './GanttResourcePanel.css';

export function GanttResourcePanel() {
  const { tasks, filter, setFilter, calendar } = useGanttStore();
  
  const allocations = calculateResourceAllocations(tasks, calendar);
  
  const handleAssigneeClick = (assignee: string) => {
    if (filter.assignee === assignee) {
      setFilter({ assignee: null });
    } else {
      setFilter({ assignee });
    }
  };
  
  const getUtilizationColor = (utilization: number): string => {
    if (utilization > 100) return 'utilization-danger';
    if (utilization > 80) return 'utilization-warning';
    return 'utilization-success';
  };
  
  const getUtilizationBarColor = (utilization: number): string => {
    if (utilization > 100) return 'bar-danger';
    if (utilization > 80) return 'bar-warning';
    return 'bar-success';
  };
  
  return (
    <div className="resource-panel">
      {/* Header */}
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Resources</h2>
          <p className="panel-subtitle">{allocations.length} team members</p>
        </div>
      </div>
      
      {/* Resource List */}
      <div className="resource-list">
        {allocations.length === 0 ? (
          <div className="resource-empty">
            <div className="resource-empty-icon" aria-hidden="true">👥</div>
            <p className="resource-empty-title">No resources assigned</p>
            <p className="resource-empty-text">Assign team members to tasks</p>
          </div>
        ) : (
          allocations.map((allocation) => (
            <ResourceCard
              key={allocation.assignee}
              allocation={allocation}
              isSelected={filter.assignee === allocation.assignee}
              onClick={() => handleAssigneeClick(allocation.assignee)}
              utilizationClass={getUtilizationColor(allocation.utilization)}
              barClass={getUtilizationBarColor(allocation.utilization)}
            />
          ))
        )}
      </div>
      
      {/* Summary */}
      {allocations.length > 0 && (
        <div className="resource-summary">
          <div className="resource-summary-row">
            <span className="resource-summary-label">Over-allocated:</span>
            <span className={`resource-summary-value ${allocations.some(a => a.overAllocated) ? 'text-danger' : 'text-success'}`}>
              {allocations.filter(a => a.overAllocated).length} of {allocations.length}
            </span>
          </div>
          <div className="resource-summary-row">
            <span className="resource-summary-label">Avg utilization:</span>
            <span className="resource-summary-value">
              {Math.round(allocations.reduce((sum, a) => sum + a.utilization, 0) / allocations.length)}%
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

interface ResourceCardProps {
  allocation: ResourceAllocation;
  isSelected: boolean;
  onClick: () => void;
  utilizationClass: string;
  barClass: string;
}

function ResourceCard({ allocation, isSelected, onClick, utilizationClass, barClass }: ResourceCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isSelected}
      className={`resource-card ${isSelected ? 'selected' : ''}`}
    >
      {/* Header row */}
      <span className="resource-card-header">
        <span className="resource-card-info">
          <span className="resource-avatar" aria-hidden="true">
            {allocation.assignee.charAt(0).toUpperCase()}
          </span>
          <span>
            <span className="resource-name">{allocation.assignee}</span>
            <span className="resource-task-count">{allocation.tasks.length} tasks</span>
          </span>
        </span>
        
        <span className={`resource-utilization-badge ${utilizationClass}`}>
          {allocation.utilization}%
          {allocation.overAllocated && <span aria-hidden="true"> ⚠️</span>}
        </span>
      </span>
      
      {/* Utilization bar */}
      <span className="resource-bar-container" aria-hidden="true">
        <span className="resource-bar-track">
          <span
            className={`resource-bar-fill ${barClass}`}
            style={{ width: `${Math.min(allocation.utilization, 100)}%` }}
          />
        </span>
        {allocation.utilization > 100 && (
          <span className="resource-bar-track resource-bar-overflow">
            <span
              className="resource-bar-fill bar-danger"
              style={{ width: `${allocation.utilization - 100}%` }}
            />
          </span>
        )}
      </span>
      
      {/* Stats row */}
      <span className="resource-stats">
        <span>Peak: {allocation.peakLoad} tasks/day</span>
        <span>Total: {allocation.totalDays} days</span>
      </span>
      
      {/* Over-allocation warning */}
      {allocation.overAllocated && (
        <span className="resource-warning">
          <span aria-hidden="true">⚠️ </span>Over-allocated on some days
        </span>
      )}
    </button>
  );
}

export default GanttResourcePanel;
