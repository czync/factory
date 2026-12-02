import type { GraphEdge, GraphEdgeOp, PublishedKnowledgeSnapshot } from './contract.ts';

// Direct edges stay at statement endpoints. Only the impact summary walks through
// called objects, views and triggers; alternatives never become confirmed locks.
function graphIndex(snapshot: PublishedKnowledgeSnapshot) {
  const nodes = new Map(snapshot.nodes.map((n) => [n.id, n]));
  const evidence = new Map(snapshot.evidence.map((e) => [e.id, e]));
  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of snapshot.edges) {
    const edges = outgoing.get(edge.from);
    if (edges) edges.push(edge);
    else outgoing.set(edge.from, [edge]);
  }
  function walk(root: string) {
    const tables = new Map<string, Set<GraphEdgeOp>>();
    const visited = new Set<string>();
    const queue = [root];
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!;
      if (visited.has(id)) continue;
      visited.add(id);
      for (const e of outgoing.get(id) ?? []) {
        if (e.resolutionStatus && e.resolutionStatus !== 'resolved') continue;
        if (nodes.get(e.to)?.kind !== 'sybase_table') {
          if (!e.ops?.includes('TRIGGER')) queue.push(e.to);
          continue;
        }
        const ops = tables.get(e.to) ?? new Set<GraphEdgeOp>();
        for (const op of e.ops ?? []) ops.add(op);
        tables.set(e.to, ops);
        if (!e.ops?.includes('WRITE')) continue;
        const events = new Set<string>();
        for (const eid of e.evidenceIds ?? []) {
          const item = evidence.get(eid);
          if (item?.op === 'WRITE') {
            const verb = /^\s*(INSERT|UPDATE|DELETE)\b/i.exec(item.detail ?? '')?.[1];
            if (verb) events.add(verb.toUpperCase());
          }
        }
        for (const trigger of outgoing.get(e.to) ?? []) {
          if (
            !trigger.ops?.includes('TRIGGER') ||
            (trigger.resolutionStatus && trigger.resolutionStatus !== 'resolved')
          )
            continue;
          const when = trigger.condition?.toUpperCase().match(/INSERT|UPDATE|DELETE/g);
          if (!when || when.some((verb) => events.has(verb))) queue.push(trigger.to);
        }
      }
    }
    return { tables, visited };
  }
  return { nodes, walk };
}
export function graphImpact(nodeId: string, snapshot: PublishedKnowledgeSnapshot) {
  const normalized = nodeId.trim().toUpperCase();
  const node = snapshot.nodes.find((n) => n.id.toUpperCase() === normalized) ?? null;
  const directEdges = node
    ? snapshot.edges.filter((e) => e.from === node.id || e.to === node.id)
    : [];
  const neighborIds = new Set(
    directEdges.flatMap((e) => [e.from, e.to]).filter((id) => id !== node?.id),
  );
  const index = graphIndex(snapshot);
  const impact = node ? index.walk(node.id) : null;
  const tables = new Set(impact?.tables.keys());
  if (node?.kind === 'sybase_table') tables.add(node.id);
  const apps = snapshot.nodes.filter((n) => {
    if (!node || n.kind !== 'app' || n.id === node.id) return false;
    const other = index.walk(n.id);
    return other.visited.has(node.id) || [...tables].some((id) => other.tables.has(id));
  });
  return {
    snapshotId: snapshot.snapshotId,
    publishedAt: snapshot.publishedAt,
    source: snapshot.source,
    node,
    directEdges,
    directNeighbors: snapshot.nodes.filter((n) => neighborIds.has(n.id)),
    sharedTables: [...tables].sort(),
    blastRadiusApps: apps.map((a) => a.id).sort(),
  };
}

export function databaseImpact(snapshot: PublishedKnowledgeSnapshot, appId?: string) {
  const index = graphIndex(snapshot);
  const selected = appId?.trim().toUpperCase();
  const apps = snapshot.nodes.filter(
    (n) => n.kind === 'app' && (!selected || n.id.toUpperCase() === selected),
  );
  const consumers = apps.map((n) => ({ id: n.id, tables: index.walk(n.id).tables }));
  const tables = snapshot.nodes
    .filter((n) => n.kind === 'sybase_table')
    .map((table) => {
      const uses = consumers
        .filter((app) => app.tables.has(table.id))
        .map((app) => {
          const direct = snapshot.edges.find((e) => e.from === app.id && e.to === table.id);
          const ops = [...app.tables.get(table.id)!].sort();
          return {
            appId: app.id,
            source: direct?.kind ?? 'extracted',
            access: direct?.label ?? ops.join('/'),
            ops,
            ...(direct?.statementCount === undefined
              ? {}
              : { statementCount: direct.statementCount }),
          };
        });
      return {
        table: table.id,
        waveLock: table.wave,
        runtimeReadsPerDay: table.runtimeReadsPerDay ?? 0,
        apps: uses,
      };
    })
    .filter((t) => !selected || t.apps.length > 0);
  return {
    snapshotId: snapshot.snapshotId,
    publishedAt: snapshot.publishedAt,
    source: snapshot.source,
    ...(selected ? { appId: selected } : {}),
    tables,
  };
}

export function sharedTableHotspots(snapshot: PublishedKnowledgeSnapshot) {
  const impact = databaseImpact(snapshot);
  const hotspots = impact.tables
    .map((entry) => {
      const writerApps = entry.apps
        .filter((a) => a.ops.includes('WRITE'))
        .map((a) => a.appId)
        .sort();
      const readerApps = entry.apps
        .filter((a) => a.ops.includes('READ'))
        .map((a) => a.appId)
        .sort();
      const hasRuntimeAudit = entry.apps.some((a) => a.source === 'runtime_audit');
      return {
        table: entry.table,
        waveLock: entry.waveLock,
        runtimeReadsPerDay: entry.runtimeReadsPerDay,
        appCount: entry.apps.length,
        writerApps,
        readerApps,
        hasRuntimeAudit,
        isSharedHotspot: entry.apps.length >= 2,
        multiWriterConflict: writerApps.length >= 2,
      };
    })
    .filter((h) => h.isSharedHotspot || h.hasRuntimeAudit)
    .sort((a, b) => b.appCount - a.appCount || a.table.localeCompare(b.table));
  return {
    snapshotId: impact.snapshotId,
    publishedAt: impact.publishedAt,
    source: impact.source,
    hotspots,
  };
}
