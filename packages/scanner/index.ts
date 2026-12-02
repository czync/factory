import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { scanCobol } from './cobol.ts';
import { createSqlScanner } from './sql.ts';
import { scanSchedules } from './schedule.ts';
import { contentId, emptyRecords, makeBundle, sha256 } from './contract.ts';
import type { Bundle, CopyContext, Manifest, Records, Sink, Span } from './contract.ts';

export interface ScanOptions {
  root: string;
  appId: string;
  copyPaths?: string[];
  ddlDir?: string;
  scheduleDir?: string;
  listing?: string;
  previous?: Bundle;
  restrictCopyToRoot?: boolean;
  excludeDir?: string;
}
function filesIn(dir: string, skip: string | undefined): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => {
      const path = resolve(dir, e.name);
      if (path === skip || ['node_modules', '.git', '.factory', 'dist'].includes(e.name)) return [];
      if (e.isDirectory()) return filesIn(path, skip);
      return e.isFile() ? [path] : [];
    });
}
function recordSink(
  appId: string,
  data: Records,
  source: (path: string) => { sha256: string },
): Sink {
  const entities = new Map(data.entities.map((e) => [e.id, e]));
  return {
    appId,
    entities,
    entity(id, kind, label = id) {
      if (!entities.has(id)) {
        const e = { id, kind, label, wave: 'W?', subtitle: '' };
        entities.set(id, e);
        data.entities.push(e);
      }
      return id;
    },
    edge(from, to, op, span, detail, opts = {}) {
      const statementId = contentId(span);
      const evidenceIds = [span, ...(opts.assignments ?? [])].map((s, i) => {
        const description = i === 0 ? detail : 'Reaching definition: ' + detail;
        const id = contentId([from, to, op, s, description]);
        data.evidence.push({
          ...s,
          id,
          from,
          to,
          op,
          detail: description,
          sourceKind: 'static_analysis',
          sha256: source(s.filePath).sha256,
        });
        return id;
      });
      const fact = {
        from,
        to,
        op,
        statementId,
        evidenceIds,
        ...(opts.condition ? { condition: opts.condition } : {}),
        ...(opts.status ? { status: opts.status } : {}),
      };
      data.facts.push({ id: contentId(fact), ...fact });
    },
    diag(object, message, span, code = 'PARSE_FALLBACK') {
      data.diagnostics.push({ object, message, span, code });
    },
    copy(context) {
      data.copySearchContext.push(context);
    },
  };
}

export function scanRepository(opts: ScanOptions) {
  const root = realpathSync(opts.root);
  const all = filesIn(root, opts.excludeDir && resolve(opts.excludeDir));
  const cobol = all.filter((p) => /\.(cob|cbl|cobol)$/i.test(p));
  const ddl = (opts.ddlDir ? filesIn(resolve(root, opts.ddlDir), undefined) : all).filter((p) =>
    /\.(sql|ddl)$/i.test(p),
  );
  const schedule = opts.scheduleDir
    ? filesIn(resolve(root, opts.scheduleDir), undefined)
    : all.filter((p) =>
        /\.(?:sh|ksh|bash|jil|autosys|jcl|cron|crontab)$|\/crontab$/i.test(p),
      );
  const copyPaths = (opts.copyPaths ?? []).map((p) => resolve(root, p));
  const listing = opts.listing ? relative(root, resolve(root, opts.listing)) : null;
  const sources: Manifest['coverage']['sources'] = Object.create(null);
  function source(path: string) {
    if (!Object.hasOwn(sources, path)) {
      const bytes = readFileSync(resolve(root, path));
      sources[path] = {
        sha256: sha256(bytes),
        bytes: bytes.length,
        lines: bytes.toString('utf8').split(/\r\n|\n|\r/).length,
      };
    }
    return sources[path]!;
  }
  const profileHash = contentId([
    'netcobol-2',
    ...(opts.restrictCopyToRoot ? ['repository-only'] : []),
    opts.appId,
    copyPaths.map((p) => relative(root, p)),
    ddl.map((p) => [relative(root, p), source(relative(root, p)).sha256]),
    listing && source(listing).sha256,
  ]);
  const units: Manifest['coverage']['units'] = Object.create(null);
  function readableCopy(path: string) {
    if (!existsSync(path)) return false;
    if (!opts.restrictCopyToRoot) return true;
    const physical = realpathSync(path);
    return physical === root || physical.startsWith(root + sep);
  }
  function fingerprint(path: string, contexts: CopyContext[]) {
    return contentId([
      profileHash,
      source(path).sha256,
      contexts
        .toSorted((a, b) => contentId(a).localeCompare(contentId(b)))
        .map((c) => [
          c.member,
          c.directories.map((d) => {
            const memberDirectory = dirname(c.member);
            const base = resolve(root, d);
            const search =
              memberDirectory === '.'
                ? [base]
                : [resolve(base, memberDirectory), base];
            // Mirror resolveCopy's library-first then directory fallback order.
            return search.flatMap((dir) => {
              if (!readableCopy(dir)) return [];
              return readdirSync(dir)
                .filter((n) => {
                  const file = n.toUpperCase(),
                    member = basename(c.member).toUpperCase();
                  return (
                    (file === member || file.startsWith(member + '.')) &&
                    readableCopy(resolve(dir, n))
                  );
                })
                .sort()
                .map((n) => [n, relative(root, realpathSync(resolve(dir, n)))]);
            });
          }),
          c.selected &&
            (readableCopy(resolve(root, c.selected))
              ? sha256(readFileSync(resolve(root, c.selected)))
              : null),
        ]),
    ]);
  }
  const result = emptyRecords();
  const stats = { scanned: 0, reused: 0 };
  const previous = opts.previous;
  const collector = recordSink(opts.appId, result, source);
  const sql = createSqlScanner(ddl, root, collector);
  sql.scanDdl();
  for (const file of cobol) {
    const path = relative(root, file);
    const old = previous?.manifest.coverage.units[path];
    const data = emptyRecords();
    const contexts = old
      ? previous!.copySearchContext.filter((c) => old.contextIds.includes(contentId(c)))
      : [];
    if (
      old &&
      previous &&
      previous.manifest.profileHash === profileHash &&
      old.fingerprint === fingerprint(path, contexts)
    ) {
      data.entities = previous.entities.filter((e) => old.entityIds.includes(e.id));
      data.facts = previous.facts.filter((f) => old.factIds.includes(f.id));
      const ids = new Set(data.facts.flatMap((f) => f.evidenceIds));
      data.evidence = previous.evidence.filter((e) => ids.has(e.id));
      data.diagnostics = previous.diagnostics.filter((d) =>
        old.diagnosticIds.includes(contentId(d)),
      );
      data.copySearchContext = contexts;
      stats.reused++;
    } else {
      const sink = recordSink(opts.appId, data, source);
      const unitSql = sql.forSink(sink);
      scanCobol(file, root, copyPaths, sink, unitSql, opts.restrictCopyToRoot);
      stats.scanned++;
    }
    for (const c of data.copySearchContext) if (c.selected) source(c.selected);
    for (const e of data.entities) collector.entity(e.id, e.kind, e.label);
    result.facts.push(...data.facts);
    result.evidence.push(...data.evidence);
    result.diagnostics.push(...data.diagnostics);
    result.copySearchContext.push(...data.copySearchContext);
    units[path] = {
      fingerprint: fingerprint(path, data.copySearchContext),
      entityIds: data.entities.map((e) => e.id).sort(),
      factIds: [...new Set(data.facts.map((f) => f.id))].sort(),
      contextIds: data.copySearchContext.map(contentId).sort(),
      diagnosticIds: data.diagnostics.map(contentId).sort(),
    };
  }
  const compiled = new Set(
    result.facts
      .filter((f) => f.from === opts.appId && f.op === 'INCLUDE' && f.to.startsWith('PROGRAM:'))
      .map((f) => f.to),
  );
  scanSchedules(schedule, root, collector, compiled);
  for (const path of [...ddl, ...schedule]) source(relative(root, path));
  for (const s of [
    ...result.evidence,
    ...result.diagnostics.map((d) => d.span),
    ...result.copySearchContext.map((c) => c.span),
  ]) {
    source(s.filePath);
    for (const site of s.copyChain) source(site.filePath);
  }
  if (listing) {
    const input = source(listing);
    const span: Span = {
      filePath: listing,
      lineStart: 1,
      lineEnd: input.lines,
      byteStart: 0,
      byteEnd: input.bytes,
      copyChain: [],
      reasons: [],
    };
    collector.diag(
      opts.appId,
      'Build listing captured by hash; compiler-specific line mapping requires verification.',
      span,
      'LISTING_UNMAPPED',
    );
  }
  function ordered<T>(rows: T[], id: (row: T) => string) {
    return [...new Map(rows.map((r) => [id(r), r])).entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => v);
  }
  result.entities = ordered(result.entities, (e) => e.id);
  result.facts = ordered(result.facts, (f) => f.id);
  result.evidence = ordered(result.evidence, (e) => e.id);
  result.diagnostics = ordered(result.diagnostics, contentId);
  result.copySearchContext = ordered(result.copySearchContext, contentId);
  const sortedSources = Object.fromEntries(
    Object.entries(sources).sort(([a], [b]) => a.localeCompare(b)),
  );
  const git = spawnSync('git', ['-C', root, 'rev-parse', '--verify', 'HEAD'], { encoding: 'utf8' });
  const coverage = { scope: 'single_repo' as const, sources: sortedSources, units, listing };
  const metadata = {
    appId: opts.appId,
    repo: basename(root),
    commit: git.status === 0 ? git.stdout.trim() : 'worktree-' + contentId(sortedSources),
    profileHash,
    coverage,
  };
  const bundle = makeBundle(metadata, result);
  if (previous?.manifest.snapshotId === bundle.manifest.snapshotId)
    bundle.manifest.publishedAt = previous.manifest.publishedAt;
  return { bundle, stats };
}
