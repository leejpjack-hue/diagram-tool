// SaveManager - Handles diagram persistence
import { MAX_IMPORT_BYTES, assertImportSize, sanitizeImportPlainText } from './importSanitizer';

export type SavedDiagramMode = 'architecture' | 'flow';
const VALID_SAVED_MODES = new Set<SavedDiagramMode>(['architecture', 'flow']);

export interface SavedDiagram {
  id: string;
  title: string;
  dslText: string;
  mode: SavedDiagramMode;
  createdAt: string;
  updatedAt: string;
  viewState?: {
    zoom: number;
    center: [number, number];
  };
}

export interface DiagramFile {
  version: string;
  exportedAt: string;
  diagram: SavedDiagram;
}

const STORAGE_KEY = 'diagram-tool-saved';
const RECENT_KEY = 'diagram-tool-recent';
const MAX_RECENT = 10;
const AUTOSAVE_INTERVAL = 30000; // 30 seconds

/** Strictly validate a persisted SavedDiagram payload loaded from localStorage. */
export function parseSavedDiagram(value: unknown): SavedDiagram | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' || !obj.id.trim()
    || typeof obj.dslText !== 'string' || obj.dslText.length > MAX_IMPORT_BYTES
    || typeof obj.mode !== 'string' || !VALID_SAVED_MODES.has(obj.mode as SavedDiagramMode)
    || typeof obj.createdAt !== 'string' || !obj.createdAt.trim()
    || typeof obj.updatedAt !== 'string' || !obj.updatedAt.trim()
  ) {
    return null;
  }

  let viewState: SavedDiagram['viewState'];
  if (obj.viewState && typeof obj.viewState === 'object' && !Array.isArray(obj.viewState)) {
    const vs = obj.viewState as Record<string, unknown>;
    if (
      typeof vs.zoom === 'number' && Number.isFinite(vs.zoom)
      && Array.isArray(vs.center) && vs.center.length === 2
      && typeof vs.center[0] === 'number' && Number.isFinite(vs.center[0])
      && typeof vs.center[1] === 'number' && Number.isFinite(vs.center[1])
    ) {
      viewState = { zoom: vs.zoom, center: [vs.center[0], vs.center[1]] };
    }
  }

  return {
    id: obj.id,
    title: sanitizeImportPlainText(typeof obj.title === 'string' ? obj.title : '', 'Untitled Diagram'),
    dslText: obj.dslText,
    mode: obj.mode as SavedDiagramMode,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
    ...(viewState ? { viewState } : {}),
  };
}

export function sanitizeSavedFilename(title: string, date = new Date().toISOString().split('T')[0]): string {
  const slug = (title || 'diagram').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'diagram';
  return `${slug}-${date}.diagram`;
}

class SaveManager {
  private autosaveTimer: ReturnType<typeof setInterval> | null = null;
  private lastSaveTime: Date | null = null;

  // Generate unique ID
  private generateId(): string {
    return `diagram-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
  }

  // Save to localStorage
  saveDiagram(diagram: Omit<SavedDiagram, 'id' | 'createdAt' | 'updatedAt'>): SavedDiagram {
    const existing = this.getCurrentDiagram();
    const now = new Date().toISOString();

    const saved: SavedDiagram = {
      ...diagram,
      title: sanitizeImportPlainText(diagram.title, 'Untitled Diagram'),
      id: existing?.id || this.generateId(),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      // Storage quota or private-mode restriction: keep in-memory state consistent.
    }
    this.lastSaveTime = new Date();

    // Add to recent list
    this.addToRecent(saved);

    return saved;
  }

  // Load current diagram
  getCurrentDiagram(): SavedDiagram | null {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (!stored || stored.length > MAX_IMPORT_BYTES) return null;
      return parseSavedDiagram(JSON.parse(stored));
    } catch {
      return null;
    }
  }

  // Export to file
  exportToFile(diagram: SavedDiagram): void {
    const file: DiagramFile = {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      diagram,
    };

    const json = JSON.stringify(file, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const filename = sanitizeSavedFilename(diagram.title);

    const link = document.createElement('a');
    link.download = filename;
    link.href = url;
    link.click();

    URL.revokeObjectURL(url);
  }

  // Import from file
  async importFromFile(file: File): Promise<SavedDiagram> {
    return new Promise((resolve, reject) => {
      try {
        assertImportSize(file);
      } catch (error) {
        reject(error);
        return;
      }
      const reader = new FileReader();

      reader.onload = (e) => {
        try {
          const content = e.target?.result as string;
          assertImportSize(file, content);
          const data = JSON.parse(content) as DiagramFile;

          // Validate structure strictly instead of spreading untrusted properties.
          if (!data || typeof data !== 'object' || !data.version || !data.diagram || typeof data.diagram !== 'object') {
            throw new Error('Invalid diagram file format');
          }

          if (typeof data.diagram.dslText !== 'string' || !data.diagram.dslText.trim() || !VALID_SAVED_MODES.has(data.diagram.mode)) {
            throw new Error('Missing required diagram data');
          }

          const now = new Date().toISOString();
          const imported: SavedDiagram = {
            id: this.generateId(),
            title: sanitizeImportPlainText(typeof data.diagram.title === 'string' ? data.diagram.title : '', 'Imported Diagram'),
            dslText: data.diagram.dslText,
            mode: data.diagram.mode,
            createdAt: typeof data.diagram.createdAt === 'string' ? data.diagram.createdAt : now,
            updatedAt: now,
          };

          resolve(imported);
        } catch {
          reject(new Error('Failed to parse diagram file'));
        }
      };

      reader.onerror = () => {
        reject(new Error('Failed to read file'));
      };

      reader.readAsText(file);
    });
  }

  // Recent diagrams
  getRecentDiagrams(): SavedDiagram[] {
    try {
      const stored = localStorage.getItem(RECENT_KEY);
      if (!stored || stored.length > MAX_IMPORT_BYTES) return [];
      const parsed = JSON.parse(stored) as unknown;
      if (!Array.isArray(parsed)) return [];
      const valid: SavedDiagram[] = [];
      for (const entry of parsed) {
        const item = parseSavedDiagram(entry);
        if (item) valid.push(item);
        if (valid.length >= MAX_RECENT) break;
      }
      return valid;
    } catch {
      return [];
    }
  }

  private addToRecent(diagram: SavedDiagram): void {
    let recent = this.getRecentDiagrams();

    // Remove if already exists
    recent = recent.filter(d => d.id !== diagram.id);

    // Add to front
    recent.unshift(diagram);

    // Keep only last 10
    recent = recent.slice(0, MAX_RECENT);

    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch {
      // Storage quota or private-mode restriction.
    }
  }

  clearRecent(): void {
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {
      // Storage unavailable.
    }
  }

  // Auto-save
  startAutosave(
    getDiagram: () => Omit<SavedDiagram, 'id' | 'createdAt' | 'updatedAt'> | null
  ): void {
    this.stopAutosave();

    this.autosaveTimer = setInterval(() => {
      const diagram = getDiagram();
      if (diagram) {
        this.saveDiagram(diagram);
        console.log('Auto-saved at', new Date().toLocaleTimeString());
      }
    }, AUTOSAVE_INTERVAL);
  }

  stopAutosave(): void {
    if (this.autosaveTimer) {
      clearInterval(this.autosaveTimer);
      this.autosaveTimer = null;
    }
  }

  getLastSaveTime(): Date | null {
    return this.lastSaveTime;
  }

  // Check if there's unsaved work
  hasUnsavedChanges(currentDsl: string): boolean {
    const saved = this.getCurrentDiagram();
    if (!saved) return currentDsl.trim().length > 0;

    return saved.dslText !== currentDsl;
  }
}

export const saveManager = new SaveManager();
