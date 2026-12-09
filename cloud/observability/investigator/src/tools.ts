import type { EvidenceSurface, IncidentInput } from './contract.ts';
import type { ProbeFinding } from './memory.ts';

/**
 * Compile-time + runtime Read-Only Tool contract.
 * Any attempt to register a write/mutating tool is rejected immediately.
 */
export interface ReadOnlyDiagnosticTool {
  id: string;
  surface: EvidenceSurface;
  accessMode: 'read-only';
  description: string;
  run: (incident: IncidentInput) => Promise<ProbeFinding>;
}

const FORBIDDEN_WRITE_PATTERNS =
  /\b(write|mutate|delete|restart|rollback|kill|terminate|execute|deploy|apply|patch|close_incident)\b/i;

export class ReadOnlyToolRegistry {
  private readonly tools = new Map<EvidenceSurface, ReadOnlyDiagnosticTool>();

  register(tool: ReadOnlyDiagnosticTool): void {
    if (tool.accessMode !== 'read-only') {
      throw new Error(`Security guardrail violation: tool "${tool.id}" must declare accessMode="read-only".`);
    }
    if (FORBIDDEN_WRITE_PATTERNS.test(tool.id)) {
      throw new Error(
        `Security guardrail violation: tool "${tool.id}" matches forbidden write/mutation pattern. All write actions must be human-executed.`,
      );
    }
    this.tools.set(tool.surface, tool);
  }

  get(surface: EvidenceSurface): ReadOnlyDiagnosticTool | undefined {
    return this.tools.get(surface);
  }

  listSurfaces(): EvidenceSurface[] {
    return [...this.tools.keys()];
  }
}
