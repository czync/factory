import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { aggregateFacts } from './contract.ts';
import { databaseImpact } from './impact.ts';
import { scanRepository } from './index.ts';

export interface SharedTableWriteViolation {
  table: string;
  ops: string[];
  access: string;
  evidencePaths: string[];
}

export interface SharedTableWriteGateResult {
  ok: boolean;
  checked: boolean;
  reason: string;
  violations: SharedTableWriteViolation[];
  unknownDiagnostics: Array<{ object: string; code: string; message: string; filePath: string; line: number }>;
}

function normalizeTableName(raw: string): string {
  const upper = raw.trim().toUpperCase();
  return upper.startsWith('TABLE:') ? upper.slice('TABLE:'.length) : upper;
}

/**
 * Stage 1 deterministic gate: scans the repository (COBOL/SQL/DDL/Schedule) and blocks any
 * static or trigger-induced WRITE to a shared table not registered in `.factory/wp04-db-alignment.json`.
 */
export function checkUnregisteredSharedTableWrites(opts: {
  root: string;
  appId: string;
  registeredTables?: string[];
  wp04AlignmentPath?: string;
}): SharedTableWriteGateResult {
  let registered = opts.registeredTables;
  if (!registered) {
    const alignmentPath = opts.wp04AlignmentPath ?? resolve(opts.root, '.factory/wp04-db-alignment.json');
    if (!existsSync(alignmentPath)) {
      return {
        ok: true,
        checked: false,
        reason: 'Skipped shared-table write gate (no .factory/wp04-db-alignment.json present)',
        violations: [],
        unknownDiagnostics: [],
      };
    }
    try {
      const parsed = JSON.parse(readFileSync(alignmentPath, 'utf8')) as { sharedTables?: unknown };
      if (!Array.isArray(parsed.sharedTables)) {
        return {
          ok: true,
          checked: false,
          reason: 'Skipped shared-table write gate (wp04-db-alignment.json missing sharedTables array)',
          violations: [],
          unknownDiagnostics: [],
        };
      }
      registered = parsed.sharedTables
        .map((entry) => {
          if (typeof entry === 'string') return entry;
          if (entry && typeof entry === 'object' && typeof (entry as { table?: unknown }).table === 'string') {
            return (entry as { table: string }).table;
          }
          if (entry && typeof entry === 'object' && typeof (entry as { name?: unknown }).name === 'string') {
            return (entry as { name: string }).name;
          }
          return '';
        })
        .filter(Boolean);
    } catch {
      return {
        ok: true,
        checked: false,
        reason: 'Skipped shared-table write gate (wp04-db-alignment.json unreadable)',
        violations: [],
        unknownDiagnostics: [],
      };
    }
  }

  const allowedSet = new Set(registered.map(normalizeTableName));
  const { bundle } = scanRepository({
    root: opts.root,
    appId: opts.appId,
    restrictCopyToRoot: true,
  });

  const snapshot = {
    snapshotId: bundle.manifest.snapshotId,
    publishedAt: bundle.manifest.publishedAt,
    source: 'published_snapshot' as const,
    nodes: bundle.entities,
    edges: aggregateFacts(bundle.facts),
    claims: [],
    evidence: bundle.evidence,
  };

  const impact = databaseImpact(snapshot, opts.appId);
  const violations: SharedTableWriteViolation[] = [];

  for (const tableEntry of impact.tables) {
    const appUse = tableEntry.apps.find((a) => a.appId.toUpperCase() === opts.appId.toUpperCase());
    if (!appUse || !appUse.ops.includes('WRITE')) continue;
    const normTable = normalizeTableName(tableEntry.table);
    const bareTable = normTable.includes('.') ? normTable.split('.').pop()! : normTable;
    if (allowedSet.has(normTable) || allowedSet.has(bareTable)) continue;

    const evidencePaths = bundle.evidence
      .filter((ev) => normalizeTableName(ev.to) === normTable && ev.op === 'WRITE')
      .map((ev) => `${ev.filePath}:${ev.lineStart}`);
    violations.push({
      table: tableEntry.table,
      ops: appUse.ops,
      access: appUse.access,
      evidencePaths: [...new Set(evidencePaths)],
    });
  }

  const unknownDiagnostics = bundle.diagnostics.map((d) => ({
    object: d.object,
    code: d.code,
    message: d.message,
    filePath: d.span.filePath,
    line: d.span.lineStart,
  }));

  if (violations.length > 0) {
    return {
      ok: false,
      checked: true,
      reason: `Unregistered shared table WRITE detected: ${violations.map((v) => v.table).join(', ')}`,
      violations,
      unknownDiagnostics,
    };
  }

  return {
    ok: true,
    checked: true,
    reason:
      unknownDiagnostics.length > 0
        ? `All static/trigger WRITE targets registered (${unknownDiagnostics.length} diagnostic item(s) require REVIEW)`
        : 'All static/trigger WRITE targets are registered in WP-04 alignment',
    violations: [],
    unknownDiagnostics,
  };
}
