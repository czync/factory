import type { EvidenceItem, EvidenceSurface, IncidentInput } from './contract.ts';

export interface PostmortemCase {
  id: string;
  serviceName: string;
  symptomKeywords: string[];
  rootCauseSummary: string;
  resolutionRunbook: string;
  confirmedAt: string;
}

export interface DomainMemoryStore {
  searchSimilarCases: (incident: IncidentInput) => Promise<PostmortemCase[]>;
  recordConfirmedCase: (entry: PostmortemCase) => Promise<void>;
}

/**
 * In-memory / JSON-serializable Domain Memory implementation for testing and local bootstrapping.
 * Production Hub deployment swaps this adapter for S3 + vector/FTS index.
 */
export class InMemoryDomainMemory implements DomainMemoryStore {
  private readonly cases: PostmortemCase[];

  constructor(seedCases: PostmortemCase[] = []) {
    this.cases = [...seedCases];
  }

  async searchSimilarCases(incident: IncidentInput): Promise<PostmortemCase[]> {
    const haystack = `${incident.serviceName} ${incident.alertName} ${incident.summary}`.toLowerCase();
    return this.cases.filter((c) => {
      const serviceMatch = c.serviceName === incident.serviceName || c.serviceName === '*';
      const keywordMatch = c.symptomKeywords.some((kw) => haystack.includes(kw.toLowerCase()));
      return serviceMatch && keywordMatch;
    });
  }

  async recordConfirmedCase(entry: PostmortemCase): Promise<void> {
    this.cases.push(entry);
  }
}

export interface ProbeFinding {
  surface: EvidenceSurface;
  /** True when the probe indicates healthy/normal baseline (used to ELIMINATE hypotheses). */
  healthy: boolean;
  /** Structured signal tags used by deterministic hypothesis evaluators. */
  signals: string[];
  evidence: EvidenceItem[];
}
