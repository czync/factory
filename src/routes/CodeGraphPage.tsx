import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { animate, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  ArrowsClockwise,
  Check,
  Clock,
  ClockCounterClockwise,
  Cpu,
  Database,
  HardDrives,
  Minus,
  Plus,
  ShieldCheck,
  Warning,
} from '@phosphor-icons/react';
import { BlurCrossfade } from '@/components/uipros/blur-crossfade';
import { NumberTicker } from '@/components/uipros/number-ticker';
import { SegmentedControl } from '@/components/uipros/segmented-control-clean';
import {
  CODEGRAPH_EDGES,
  CODEGRAPH_NODES,
  type CodeGraphEdge,
  type CodeGraphNode,
  type OpenWikiClaim,
} from '@/data/factoryWorkspaceData';
import { useFactory } from '@/data/store';
import {
  factoryQueryKeys,
  fetchFactEvidence,
  fetchGraph,
  fetchGraphImpact,
  fetchWiki,
  type ServerGraphEdge,
  type ServerGraphNode,
} from '@/lib/factoryApi';
import { renderInlineCode } from '@/lib/inlineCode';
import { EASE_CALM, SPRING_INDICATOR } from '@/lib/motion';

type DependencyFilter = 'all' | 'sybase-only';

// Fitted tight around node bounds (x: 34..824, y: 44..414) + 24px breathing margin
const BASE_VIEWBOX = {
  x: 10,
  y: 20,
  w: 838,
  h: 418,
} as const;

function getZoomedViewBox(
  zoom: number,
  base: { x: number; y: number; w: number; h: number } = BASE_VIEWBOX,
) {
  const cx = base.x + base.w / 2;
  const cy = base.y + base.h / 2;
  const w = base.w / zoom;
  const h = base.h / zoom;
  return {
    x: cx - w / 2,
    y: cy - h / 2,
    w,
    h,
  };
}

function mapServerKind(kind: ServerGraphNode['kind']): CodeGraphNode['kind'] {
  if (kind === 'target_infra') return 'target_db';
  return kind;
}

function mapKindToColumn(kind: CodeGraphNode['kind']): number {
  switch (kind) {
    case 'scheduler':
      return 0;
    case 'app':
    case 'program':
      return 1;
    case 'procedure':
    case 'view':
    case 'trigger':
      return 2;
    case 'sybase_table':
      return 3;
    case 'target_db':
      return 4;
  }
}

function mapKindToTone(kind: CodeGraphNode['kind']): CodeGraphNode['tone'] {
  switch (kind) {
    case 'sybase_table':
      return 'amber';
    case 'target_db':
      return 'emerald';
    case 'procedure':
    case 'view':
    case 'trigger':
      return 'rose';
    case 'scheduler':
      return 'muted';
    case 'app':
    case 'program':
      return 'accent';
  }
}

function mapServerGraphToCanvas(
  serverNodes: readonly ServerGraphNode[],
  serverEdges: readonly ServerGraphEdge[],
): {
  nodes: CodeGraphNode[];
  edges: CodeGraphEdge[];
  viewBox: { x: number; y: number; w: number; h: number };
} {
  if (serverNodes.length === 0) {
    return { nodes: [], edges: [], viewBox: { ...BASE_VIEWBOX } };
  }

  const presetByKey = new Map<string, CodeGraphNode>();
  for (const preset of CODEGRAPH_NODES) {
    presetByKey.set(preset.code.toUpperCase(), preset);
    presetByKey.set(preset.name.toUpperCase(), preset);
  }

  const sybaseTableIds = new Set(
    serverNodes.filter((n) => n.kind === 'sybase_table').map((n) => n.id.toUpperCase()),
  );

  const serverEdgesByNode = new Map<string, ServerGraphEdge[]>();
  for (const edge of serverEdges) {
    const f = edge.from.toUpperCase();
    const t = edge.to.toUpperCase();
    if (!serverEdgesByNode.has(f)) serverEdgesByNode.set(f, []);
    if (!serverEdgesByNode.has(t)) serverEdgesByNode.set(t, []);
    serverEdgesByNode.get(f)!.push(edge);
    serverEdgesByNode.get(t)!.push(edge);
  }

  const allPresetMatch = serverNodes.every((n) => presetByKey.has(n.id.toUpperCase()));
  const colCounts = new Map<number, number>();
  const COL_X = [34, 246, 468, 690, 920];

  const nodes: CodeGraphNode[] = serverNodes.map((sn) => {
    const kind = mapServerKind(sn.kind);
    const key = sn.id.toUpperCase();
    const preset = allPresetMatch ? presetByKey.get(key) : undefined;
    const col = mapKindToColumn(kind);
    const row = colCounts.get(col) ?? 0;
    colCounts.set(col, row + 1);

    const width = kind === 'sybase_table' ? 210 : 196;
    const height = 64;
    const x = preset ? preset.x : (COL_X[col] ?? 34 + col * 224);
    const y = preset ? preset.y : 44 + row * 94;

    const touchedEdges = serverEdgesByNode.get(key) ?? [];
    const linkedTables = new Set<string>();
    for (const e of touchedEdges) {
      if (sybaseTableIds.has(e.to.toUpperCase())) linkedTables.add(e.to);
      if (sybaseTableIds.has(e.from.toUpperCase())) linkedTables.add(e.from);
    }
    const sybaseLock = kind === 'sybase_table' || linkedTables.size > 0;

    return {
      id: sn.id,
      code: sn.id,
      name: sn.label === sn.id ? sn.subtitle || sn.label : sn.label,
      kind,
      wave: sn.wave,
      subtitle: sn.subtitle || `${kind} · Wave ${sn.wave}`,
      x,
      y,
      width,
      height,
      tone: mapKindToTone(kind),
      mcpTool: kind === 'sybase_table' ? 'factory_db_dependencies' : 'knowledge_graph_impact',
      sharedTable:
        linkedTables.size > 0
          ? [...linkedTables].join(', ')
          : kind === 'sybase_table'
            ? sn.id
            : 'None',
      runtimeAudit:
        sn.runtimeReadsPerDay !== undefined
          ? `${sn.runtimeReadsPerDay.toLocaleString()} reads / day`
          : 'No runtime window',
      sybaseLock,
      claims: [],
    };
  });

  const nodeIdSet = new Set(nodes.map((n) => n.id));
  const edges: CodeGraphEdge[] = serverEdges
    .filter((se) => nodeIdSet.has(se.from) && nodeIdSet.has(se.to))
    .map((se, idx) => {
      const sybaseLock =
        sybaseTableIds.has(se.from.toUpperCase()) ||
        sybaseTableIds.has(se.to.toUpperCase()) ||
        se.kind === 'blast_radius';
      const opsLabel = se.ops && se.ops.length > 0 ? `[${se.ops.join('/')}] ` : '';
      return {
        id: `srv-edge-${idx}-${se.from}-${se.to}`,
        source: se.from,
        target: se.to,
        kind: se.kind,
        label: [opsLabel + se.label, se.condition, se.resolutionStatus === 'resolved' ? undefined : se.resolutionStatus].filter(Boolean).join(' · '),
        sybaseLock,
        ops: se.ops,
        statementCount: se.statementCount,
        evidenceCount: se.evidenceCount,
      };
    });

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  const pad = 28;
  const viewBox = {
    x: minX - pad,
    y: minY - pad,
    w: Math.max(640, maxX - minX + pad * 2),
    h: Math.max(340, maxY - minY + pad * 2),
  };

  return { nodes, edges, viewBox };
}

function computeEdgePath(source: CodeGraphNode, target: CodeGraphNode): string {
  const sx = source.x + source.width;
  const sy = source.y + source.height / 2;
  const tx = target.x;
  const ty = target.y + target.height / 2;
  const dx = Math.max(48, (tx - sx) * 0.5);
  return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
}

function getNodeStatusColor(tone: CodeGraphNode['tone']): string {
  switch (tone) {
    case 'accent':
      return 'var(--accent)';
    case 'amber':
      return 'var(--amber)';
    case 'emerald':
      return 'var(--emerald)';
    case 'rose':
      return 'var(--rose)';
    case 'muted':
      return 'var(--text-tertiary)';
  }
}

function getKindLabel(kind: CodeGraphNode['kind']): string {
  switch (kind) {
    case 'app':
      return 'Application';
    case 'program':
      return 'COBOL Program';
    case 'procedure':
      return 'Stored Procedure';
    case 'view':
      return 'Database View';
    case 'trigger':
      return 'DB Trigger';
    case 'sybase_table':
      return 'Sybase Shared Lock';
    case 'target_db':
      return 'Target RDS';
    case 'scheduler':
      return 'Batch Scheduler';
  }
}

function getEdgeKindBadge(kind: CodeGraphEdge['kind']): {
  label: string;
  color: string;
  background: string;
} {
  switch (kind) {
    case 'blast_radius':
      return {
        label: 'Blast radius',
        color: 'var(--amber-text)',
        background: 'var(--amber-soft)',
      };
    case 'runtime_audit':
      return {
        label: 'Runtime audit',
        color: 'var(--accent-text)',
        background: 'var(--accent-soft)',
      };
    case 'extracted':
      return {
        label: 'Extracted',
        color: 'var(--emerald-text)',
        background: 'var(--emerald-soft)',
      };
  }
}

function computeNeighborhood(
  anchorNode: CodeGraphNode | undefined,
  visibleEdges: readonly CodeGraphEdge[],
  nodeMap: ReadonlyMap<string, CodeGraphNode>,
) {
  const edgeSet = new Set<string>();
  const nodeSet = new Set<string>();
  const upstream: Array<{ node: CodeGraphNode; edge: CodeGraphEdge }> = [];
  const downstream: Array<{ node: CodeGraphNode; edge: CodeGraphEdge }> = [];

  if (!anchorNode) {
    return {
      connectedEdgeIds: edgeSet,
      connectedNodeIds: nodeSet,
      upstreamLinks: upstream,
      downstreamLinks: downstream,
    };
  }

  nodeSet.add(anchorNode.id);

  const touchedSybaseTables = new Set<string>();
  for (const edge of visibleEdges) {
    if (edge.source === anchorNode.id) {
      edgeSet.add(edge.id);
      nodeSet.add(edge.target);
      const targetNode = nodeMap.get(edge.target);
      if (targetNode) {
        downstream.push({ node: targetNode, edge });
        if (targetNode.kind === 'sybase_table') {
          touchedSybaseTables.add(targetNode.id);
        }
      }
    } else if (edge.target === anchorNode.id) {
      edgeSet.add(edge.id);
      nodeSet.add(edge.source);
      const sourceNode = nodeMap.get(edge.source);
      if (sourceNode) {
        upstream.push({ node: sourceNode, edge });
        if (sourceNode.kind === 'sybase_table') {
          touchedSybaseTables.add(sourceNode.id);
        }
      }
    }
  }

  for (const tableId of touchedSybaseTables) {
    for (const edge of visibleEdges) {
      if ((edge.source === tableId || edge.target === tableId) && edge.kind === 'blast_radius') {
        edgeSet.add(edge.id);
        nodeSet.add(edge.source);
        nodeSet.add(edge.target);
      }
    }
  }

  return {
    connectedEdgeIds: edgeSet,
    connectedNodeIds: nodeSet,
    upstreamLinks: upstream,
    downstreamLinks: downstream,
  };
}

interface LinkRowProps {
  direction: 'up' | 'down';
  node: CodeGraphNode;
  edge: CodeGraphEdge;
  onSelect: (nodeId: string) => void;
}

function LinkRow({ direction, node, edge, onSelect }: LinkRowProps) {
  const badge = getEdgeKindBadge(edge.kind);
  return (
    <button
      type="button"
      onClick={() => onSelect(node.id)}
      className="card-link-row flex w-full cursor-pointer items-center justify-between rounded-[5px] px-2.5 py-2 text-left"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-[12px] font-medium">
          {direction === 'up' ? (
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-tertiary)' }}>
              In
            </span>
          ) : (
            <span className="shrink-0 inline-flex" style={{ color: 'var(--text-tertiary)' }}>
              <ArrowRight size={11} />
            </span>
          )}
          <span className="truncate" style={{ color: 'var(--text-primary)' }}>
            {node.kind === 'sybase_table' ? (
              <span className="font-mono">{node.name}</span>
            ) : (
              <>
                <span className="font-mono">{node.code}</span> · {node.name}
              </>
            )}
          </span>
        </div>
        <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          {edge.label}
        </div>
      </div>
      <span
        className="ml-2 shrink-0 rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium"
        style={{ color: badge.color, background: badge.background }}
      >
        {badge.label}
      </span>
    </button>
  );
}

export function CodeGraphPage() {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const navigate = useNavigate();
  const {
    units,
    onboardingApps,
    openInspector,
    selectedCodeGraphNodeId: selectedNodeId,
    setSelectedCodeGraphNodeId: setSelectedNodeId,
    setSelectedOnboardingAppId,
    pushToast,
  } = useFactory();

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [filter, setFilter] = useState<DependencyFilter>('all');
  const [zoom, setZoom] = useState<number>(1);
  const [vb, setVb] = useState(() => getZoomedViewBox(1));
  const [newlyHighlightedEdges, setNewlyHighlightedEdges] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const vbRef = useRef(vb);
  const nodeRefs = useRef<Array<SVGGElement | null>>([]);

  // Live factory-server /api/graph query — never backfill demo nodes/edges when server responds
  const graphQuery = useQuery({
    queryKey: factoryQueryKeys.graph,
    queryFn: fetchGraph,
    retry: false,
  });

  const isLiveGraph = Boolean(graphQuery.data);
  const snapshotSource = graphQuery.data?.source ?? (isLiveGraph ? 'reference_fixture' : 'offline');
  const snapshotId = graphQuery.data?.snapshotId ?? 'offline';

  const { graphNodes, allEdges, baseViewBox } = useMemo(() => {
    if (graphQuery.data) {
      const mapped = mapServerGraphToCanvas(graphQuery.data.nodes, graphQuery.data.edges);
      return {
        graphNodes: mapped.nodes,
        allEdges: mapped.edges,
        baseViewBox: mapped.viewBox,
      };
    }
    return {
      graphNodes: CODEGRAPH_NODES,
      allEdges: CODEGRAPH_EDGES,
      baseViewBox: BASE_VIEWBOX,
    };
  }, [graphQuery.data]);

  useEffect(() => {
    vbRef.current = vb;
  }, [vb]);

  // Smoothly animate SVG viewBox numbers on zoom (never CSS scale() clipping)
  useEffect(() => {
    if (prefersReducedMotion) {
      return;
    }
    const next = getZoomedViewBox(zoom, baseViewBox);
    const from = vbRef.current;
    const controls = animate(0, 1, {
      ...SPRING_INDICATOR,
      onUpdate: (t) => {
        setVb({
          x: from.x + (next.x - from.x) * t,
          y: from.y + (next.y - from.y) * t,
          w: from.w + (next.w - from.w) * t,
          h: from.h + (next.h - from.h) * t,
        });
      },
    });
    return () => controls.stop();
  }, [zoom, prefersReducedMotion, baseViewBox]);

  const effectiveVb = prefersReducedMotion ? getZoomedViewBox(zoom, baseViewBox) : vb;

  const nodeMap = useMemo(() => {
    const map = new Map<string, CodeGraphNode>();
    for (const node of graphNodes) {
      map.set(node.id, node);
    }
    return map;
  }, [graphNodes]);

  const selectedNode = useMemo(() => {
    const direct = nodeMap.get(selectedNodeId);
    if (direct) return direct;
    const targetUpper = selectedNodeId.toUpperCase();
    return (
      graphNodes.find(
        (n) =>
          n.id.toUpperCase() === targetUpper ||
          n.code.toUpperCase() === targetUpper ||
          n.name.toUpperCase() === targetUpper,
      ) ?? graphNodes[0]
    );
  }, [graphNodes, nodeMap, selectedNodeId]);

  // Live factory-server /api/wiki/:appId query for selected app nodes
  const wikiQuery = useQuery({
    queryKey: [...factoryQueryKeys.wiki(selectedNode?.code ?? ''), snapshotId],
    queryFn: async () => {
      const wiki = await fetchWiki(selectedNode?.code ?? '');
      if (wiki.snapshotId && wiki.snapshotId !== snapshotId) throw Error('Graph snapshot changed');
      return wiki;
    },
    enabled: Boolean(isLiveGraph && selectedNode && selectedNode.kind === 'app'),
    retry: false,
  });

  // Live factory-server /api/facts/evidence query for selected node
  const evidenceQuery = useInfiniteQuery({
    queryKey: factoryQueryKeys.evidence(selectedNode?.code ?? '', snapshotId),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const page = await fetchFactEvidence({ node: selectedNode?.code, limit: 20, offset: pageParam });
      if (page.snapshotId !== snapshotId) throw Error('Graph snapshot changed');
      return page;
    },
    getNextPageParam: (last, _pages, offset) => {
      const next = offset + last.items.length;
      return last.items.length > 0 && next < last.total ? next : undefined;
    },
    enabled: Boolean(isLiveGraph && selectedNode),
    retry: false,
  });
  const impactQuery = useQuery({
    queryKey: ['factory', 'impact', snapshotId, selectedNode?.code],
    queryFn: async () => {
      const impact = await fetchGraphImpact(selectedNode?.code ?? '');
      if (impact.snapshotId !== snapshotId) throw Error('Graph snapshot changed');
      return impact;
    },
    enabled: Boolean(isLiveGraph && selectedNode),
    retry: false,
  });

  const activeClaims = useMemo<Array<OpenWikiClaim & { status?: string }>>(() => {
    if (!selectedNode) return [];
    // When server responded, never backfill demo fixture claims on empty response
    if (isLiveGraph) {
      const serverClaims = wikiQuery.data?.claims ?? [];
      return serverClaims.map((c) => ({
        id: c.id,
        text: c.summary,
        filePath: c.filePath,
        line: c.line,
        sha256Short: c.sha256Short,
        fresh: c.verified === true,
        status: c.status,
        mcpTool: 'knowledge_graph_impact',
        verifiedAt: c.verified
          ? 'live SHA-256'
          : c.evidenceSource === 'local_repo_sha256'
            ? c.status
            : 'server snapshot',
      }));
    }
    return selectedNode.claims;
  }, [isLiveGraph, selectedNode, wikiQuery.data]);

  const visibleEdges = useMemo(
    () => (filter === 'sybase-only' ? allEdges.filter((edge) => edge.sybaseLock) : allEdges),
    [allEdges, filter],
  );

  const { upstreamLinks, downstreamLinks } = useMemo(
    () => computeNeighborhood(selectedNode, visibleEdges, nodeMap),
    [selectedNode, visibleEdges, nodeMap],
  );

  const canvasAnchorNode = useMemo(
    () => (hoveredNodeId ? (nodeMap.get(hoveredNodeId) ?? selectedNode) : selectedNode),
    [hoveredNodeId, nodeMap, selectedNode],
  );

  const { connectedEdgeIds, connectedNodeIds } = useMemo(
    () => computeNeighborhood(canvasAnchorNode, visibleEdges, nodeMap),
    [canvasAnchorNode, visibleEdges, nodeMap],
  );

  const updateEdgeDrawIn = (nextAnchorId: string, nextFilter: DependencyFilter) => {
    const nextEdges =
      nextFilter === 'sybase-only' ? allEdges.filter((edge) => edge.sybaseLock) : allEdges;
    const nextAnchor = nodeMap.get(nextAnchorId) ?? graphNodes[0];
    const nextSet = computeNeighborhood(nextAnchor, nextEdges, nodeMap).connectedEdgeIds;
    const fresh = new Set<string>();
    for (const id of nextSet) {
      if (!connectedEdgeIds.has(id)) {
        fresh.add(id);
      }
    }
    setNewlyHighlightedEdges(fresh);
  };

  const selectNode = (nodeId: string) => {
    updateEdgeDrawIn(nodeId, filter);
    setSelectedNodeId(nodeId);
  };

  const handleFilterChange = (nextFilter: DependencyFilter) => {
    updateEdgeDrawIn(hoveredNodeId ?? selectedNodeId, nextFilter);
    setFilter(nextFilter);
  };

  const handleInspectSelectedApp = (node: CodeGraphNode) => {
    const matchedUnit = units.find((u) => u.id === node.code || u.code === node.code);
    if (matchedUnit) {
      openInspector(matchedUnit.id, 'deps');
      return;
    }
    const matchedOnboarding = onboardingApps.find((o) => o.id === node.code);
    if (matchedOnboarding) {
      setSelectedOnboardingAppId(matchedOnboarding.id);
      void navigate({ to: '/onboarding' });
      pushToast('info', `Opened ${node.code} in Onboarding`, node.name);
      return;
    }
    pushToast('info', `${node.code} · ${node.name}`, 'Tracked in CodeGraph dependency index');
  };

  const sybaseEdgeCount = useMemo(
    () => allEdges.filter((edge) => edge.sybaseLock).length,
    [allEdges],
  );

  const handleZoomIn = () => setZoom((prev) => Math.min(1.35, Number((prev + 0.15).toFixed(2))));
  const handleZoomOut = () => setZoom((prev) => Math.max(0.7, Number((prev - 0.15).toFixed(2))));
  const handleReset = () => {
    const firstId = graphNodes[0]?.id ?? '';
    setZoom(1);
    updateEdgeDrawIn(firstId, 'all');
    setFilter('all');
    setSelectedNodeId(firstId);
  };

  const handleNodeKeyDown = (e: React.KeyboardEvent<SVGGElement>, idx: number, nodeId: string) => {
    const total = graphNodes.length;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectNode(nodeId);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      const nextIdx = (idx + 1) % total;
      nodeRefs.current[nextIdx]?.focus();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const prevIdx = (idx - 1 + total) % total;
      nodeRefs.current[prevIdx]?.focus();
    }
  };

  if (!selectedNode) {
    return (
      <section className="marlow-page" aria-label="Empty CodeGraph Snapshot">
        <div className="marlow-card max-w-lg p-6">
          <div className="mb-1.5 font-mono text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
            {snapshotSource === 'published_snapshot'
              ? `snapshot · ${snapshotId}`
              : 'factory-server · empty'}
          </div>
          <h2 className="text-[16px] font-bold" style={{ color: 'var(--text-primary)' }}>
            Published snapshot has 0 nodes
          </h2>
          <p className="mt-1.5 text-[13.5px]" style={{ color: 'var(--text-secondary)' }}>
            No entities or dependency edges are present in this snapshot. Run{' '}
            <code className="font-mono">factory scan --push</code> or ingest a fact bundle to
            populate the ledger.
          </p>
        </div>
      </section>
    );
  }

  const unverifiedCount = activeClaims.filter((c) => !c.fresh).length;
  const activeEvidence = isLiveGraph ? (evidenceQuery.data?.pages.flatMap((page) => page.items) ?? []) : [];
  const statusChipLabel = !isLiveGraph
    ? (graphQuery.isPending ? 'Loading · reference fixture' : 'Offline · reference fixture')
    : snapshotSource === 'published_snapshot'
      ? `Snapshot · ${snapshotId}`
      : 'Server · reference fixture';

  return (
    <section className="marlow-page" aria-label="CodeGraph and OpenWiki Inspector">
      {/* Marlow Breadcrumbs */}
      <div className="marlow-crumbs">
        <Link to="/">Workspace</Link>
        <span className="marlow-crumbs-sep">›</span>
        <span>CodeGraph</span>
        <span className="marlow-crumbs-sep">›</span>
        <span className="marlow-crumbs-cur">AST &amp; Sybase Audit</span>
      </div>

      {/* Marlow Title + Actions Row */}
      <div className="marlow-title-row">
        <h1 className="marlow-h1">
          <span>CodeGraph Audit:</span>
          <span className="marlow-h1-scope">
            {selectedNode.kind === 'sybase_table' ? selectedNode.name : selectedNode.code}
          </span>
        </h1>

        <div className="marlow-actions">
          <select aria-label="Select graph node" value={selectedNode.id}
            className="max-w-52 rounded border px-2 text-sm"
            onChange={(event) => selectNode(event.currentTarget.value)}>
            {graphNodes.map((node) => <option key={node.id} value={node.id}>{node.code}</option>)}
          </select>
          {/* Unified 34px Zoom & Reset Control Group */}
          <div
            className="inline-flex h-[34px] items-center rounded-[6px] border overflow-hidden"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={zoom <= 0.7}
              aria-label="Zoom out"
              className="inline-flex h-full w-8 items-center justify-center border-0 bg-transparent cursor-pointer transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ color: 'var(--text-primary)' }}
            >
              <Minus size={14} />
            </button>
            <span
              className="inline-flex h-full min-w-[46px] items-center justify-center border-x px-2 font-mono text-[12px] tabular-nums"
              style={{
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={zoom >= 1.35}
              aria-label="Zoom in"
              className="inline-flex h-full w-8 items-center justify-center border-0 bg-transparent cursor-pointer transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ color: 'var(--text-primary)' }}
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              onClick={handleReset}
              aria-label="Reset zoom and selection"
              className="inline-flex h-full items-center gap-1.5 border-0 border-l bg-transparent px-2.5 text-[13px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            >
              <ArrowsClockwise size={13} />
              <span>Reset</span>
            </button>
          </div>

          {selectedNode.kind === 'app' && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => handleInspectSelectedApp(selectedNode)}
            >
              <span>Inspect {selectedNode.code}</span>
              <ArrowUpRight size={15} weight="bold" />
            </button>
          )}
        </div>
      </div>

      {/* Marlow Metadata Strip */}
      <div className="marlow-meta">
        <span className="marlow-meta-strong">
          <span className={isLiveGraph ? 'dot-live' : 'dot-offline'} aria-hidden="true" />
          {statusChipLabel}
        </span>
        <button type="button" className="btn-ghost" disabled={graphQuery.isFetching}
          onClick={async () => {
            const refreshed = await graphQuery.refetch();
            if (refreshed.data?.snapshotId !== snapshotId || !isLiveGraph) return;
            void impactQuery.refetch();
            void evidenceQuery.refetch();
            if (selectedNode.kind === 'app') void wikiQuery.refetch();
          }}>
          Refresh snapshot
        </button>
        {graphQuery.isRefetchError && <span role="status">Refresh failed · showing previous snapshot</span>}
        <span>Entities: {graphNodes.length}</span>
        <span>Edges: {allEdges.length}</span>
        <span>Sybase Lock Edges: {sybaseEdgeCount}</span>
        <span>Runtime Audit: {selectedNode.runtimeAudit}</span>
      </div>

      {/* Marlow Underline Filter Tabs (gliding spring indicator) */}
      <div className="mt-4">
        <SegmentedControl<DependencyFilter>
          variant="underline"
          kind="tabs"
          size="md"
          value={filter}
          onChange={handleFilterChange}
          aria-label="Dependency filter"
          options={[
            { value: 'all', label: 'All Dependencies', count: allEdges.length },
            { value: 'sybase-only', label: 'Sybase Shared Locks', count: sybaseEdgeCount },
          ]}
        />
      </div>

      {/* Crisp Marlow Card Hosting Interactive Graph + Node Inspector */}
      <div className="marlow-card mt-4 grid min-h-[560px] flex-1 grid-cols-1 xl:grid-cols-[minmax(0,1fr)_372px]">
        {/* Left Interactive SVG CodeGraph Canvas */}
        <div
          className="relative flex min-h-[440px] items-center justify-center overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            backgroundImage: 'radial-gradient(var(--graph-grid) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          {/* Interactive SVG Graph — zoomed cleanly via viewBox without CSS transform clipping */}
          <div className="flex h-full w-full items-center justify-center overflow-auto px-5 py-10">
          <svg
            viewBox={`${effectiveVb.x.toFixed(1)} ${effectiveVb.y.toFixed(1)} ${effectiveVb.w.toFixed(1)} ${effectiveVb.h.toFixed(1)}`}
            className="h-full max-h-[520px] w-full"
            role="group"
            aria-label="Application and Sybase dependency graph"
          >
            <defs>
              <marker
                id="arrow-default"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--graph-edge)" />
              </marker>
              <marker
                id="arrow-accent"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--accent)" />
              </marker>
              <marker
                id="arrow-amber"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--amber)" />
              </marker>
            </defs>

            {/* Edges */}
            {visibleEdges.map((edge) => {
              const source = nodeMap.get(edge.source);
              const target = nodeMap.get(edge.target);
              if (!source || !target) return null;

              const isHighlighted = connectedEdgeIds.has(edge.id);
              const isDirectSelected =
                edge.source === canvasAnchorNode?.id || edge.target === canvasAnchorNode?.id;
              const isBlast = edge.kind === 'blast_radius';

              const stroke = isHighlighted
                ? isBlast
                  ? 'var(--amber)'
                  : isDirectSelected
                    ? 'var(--accent)'
                    : 'var(--amber)'
                : 'var(--graph-edge)';

              const markerEnd = isHighlighted
                ? isBlast
                  ? 'url(#arrow-amber)'
                  : isDirectSelected
                    ? 'url(#arrow-accent)'
                    : 'url(#arrow-amber)'
                : 'url(#arrow-default)';

              const shouldDrawIn =
                isHighlighted && newlyHighlightedEdges.has(edge.id) && !prefersReducedMotion;

              return (
                <motion.path
                  key={shouldDrawIn ? `${edge.id}-${canvasAnchorNode?.id ?? ''}` : edge.id}
                  d={computeEdgePath(source, target)}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isHighlighted ? 2 : 1.35}
                  strokeDasharray={isBlast ? '5 4' : undefined}
                  markerEnd={markerEnd}
                  initial={shouldDrawIn ? { pathLength: 0, opacity: 0.4 } : false}
                  animate={{ pathLength: 1, opacity: isHighlighted ? 1 : 0.35 }}
                  transition={
                    shouldDrawIn
                      ? { duration: 0.24, ease: EASE_CALM }
                      : { duration: 0.14, ease: EASE_CALM }
                  }
                />
              );
            })}

            {/* Nodes — opaque fills with contrast-safe muted tokens (never group opacity: 0.55) */}
            {graphNodes.map((node, idx) => {
              const isSelected = node.id === selectedNode.id;
              const isHovered = hoveredNodeId === node.id;
              const isFocused = focusedNodeId === node.id;
              const isInBlast = connectedNodeIds.has(node.id);
              const isDimmedByFilter = filter === 'sybase-only' && !node.sybaseLock;
              const isDbNode = node.kind === 'sybase_table';

              const strokeColor =
                isSelected || isHovered
                  ? 'var(--accent)'
                  : isDbNode && isInBlast
                    ? 'color-mix(in srgb, var(--amber) 58%, transparent)'
                    : isInBlast
                      ? 'var(--border-strong)'
                      : 'var(--border-hairline)';

              const primaryFill = isInBlast ? 'var(--text-primary)' : 'var(--text-secondary)';
              const secondaryFill = isInBlast
                ? node.kind === 'target_db'
                  ? 'var(--emerald-text)'
                  : 'var(--text-secondary)'
                : 'var(--text-tertiary)';

              return (
                <g
                  key={node.id}
                  ref={(el) => {
                    nodeRefs.current[idx] = el;
                  }}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => selectNode(node.id)}
                  onMouseEnter={() => {
                    updateEdgeDrawIn(node.id, filter);
                    setHoveredNodeId(node.id);
                  }}
                  onMouseLeave={() => {
                    if (hoveredNodeId === node.id) {
                      updateEdgeDrawIn(selectedNodeId, filter);
                    }
                    setHoveredNodeId((curr) => (curr === node.id ? null : curr));
                  }}
                  onFocus={() => setFocusedNodeId(node.id)}
                  onBlur={() => setFocusedNodeId((curr) => (curr === node.id ? null : curr))}
                  role="button"
                  tabIndex={node.id === (focusedNodeId ?? selectedNode.id) ? 0 : -1}
                  aria-pressed={isSelected}
                  aria-label={`${node.code} ${node.name}`}
                  onKeyDown={(event) => handleNodeKeyDown(event, idx, node.id)}
                  className="outline-none"
                  style={{
                    cursor: 'pointer',
                    opacity: isDimmedByFilter ? 0.35 : 1,
                    transition: 'opacity 140ms var(--ease-calm)',
                  }}
                >
                  {isFocused && (
                    <rect
                      x={-3}
                      y={-3}
                      width={node.width + 6}
                      height={node.height + 6}
                      rx={10}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={2}
                      strokeDasharray="4 2"
                    />
                  )}

                  <rect
                    width={node.width}
                    height={node.height}
                    rx={7}
                    fill="var(--graph-node-bg)"
                    stroke={strokeColor}
                    strokeWidth={isSelected ? 1.8 : 1.1}
                  />

                  {isDbNode ? (
                    <>
                      <text
                        x={14}
                        y={25}
                        fill={isInBlast ? 'var(--amber-text)' : 'var(--text-tertiary)'}
                        fontFamily="var(--font-sans)"
                        fontSize={11}
                        fontWeight={500}
                      >
                        Sybase · Shared Lock
                      </text>
                      <text
                        x={14}
                        y={46}
                        fill={primaryFill}
                        fontFamily="var(--font-mono)"
                        fontSize={12}
                        fontWeight={600}
                      >
                        {node.name}
                      </text>
                    </>
                  ) : (
                    <>
                      <text
                        x={14}
                        y={26}
                        fill={primaryFill}
                        fontFamily={node.kind === 'app' ? 'var(--font-mono)' : 'var(--font-sans)'}
                        fontSize={12.5}
                        fontWeight={600}
                      >
                        {node.code}
                      </text>
                      <text
                        x={14}
                        y={44}
                        fill={secondaryFill}
                        fontFamily="var(--font-sans)"
                        fontSize={11.5}
                      >
                        {node.name}
                      </text>
                      <circle
                        cx={node.width - 16}
                        cy={20}
                        r={3.5}
                        fill={isInBlast ? getNodeStatusColor(node.tone) : 'var(--text-tertiary)'}
                      />
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Bottom-left compact edge legend */}
        <div
          className="absolute bottom-3.5 left-4 flex items-center gap-4 rounded-[7px] border px-3 py-1.5 text-[11px]"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-hairline)',
            color: 'var(--text-secondary)',
          }}
        >
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-0.5 w-3.5 rounded"
              style={{ background: 'var(--accent)' }}
            />
            Direct
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-0.5 w-3.5"
              style={{ borderTop: '2px dashed var(--amber)' }}
            />
            Blast Radius
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-0.5 w-3.5 rounded"
              style={{ background: 'var(--graph-edge)' }}
            />
            Extracted
          </span>
        </div>
      </div>

      {/* Right 372px Inspector Pane */}
      <aside
        className="flex flex-col min-h-0 overflow-y-auto border-t xl:border-t-0 xl:border-l"
        style={{
          borderColor: 'var(--border-hairline)',
          background: 'var(--bg-surface)',
        }}
        aria-label="Node Inspector"
      >
        <BlurCrossfade id={selectedNode.id} duration={140} blur={2} morph="none">
          {/* Selected Node Header & Metadata */}
          <div className="border-b px-4.5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className="inline-flex items-center gap-1.5 rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium"
                  style={{
                    background:
                      selectedNode.kind === 'sybase_table'
                        ? 'var(--amber-soft)'
                        : 'var(--bg-subtle)',
                    color:
                      selectedNode.kind === 'sybase_table'
                        ? 'var(--amber-text)'
                        : 'var(--text-secondary)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  {selectedNode.kind === 'sybase_table' ? (
                    <Database size={11} />
                  ) : selectedNode.kind === 'target_db' ? (
                    <HardDrives size={11} />
                  ) : selectedNode.kind === 'scheduler' ? (
                    <Clock size={11} />
                  ) : (
                    <Cpu size={11} />
                  )}
                  {getKindLabel(selectedNode.kind)}
                </span>
                <span
                  className="font-mono text-[11px] tabular-nums"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  Wave {selectedNode.wave}
                </span>
              </div>

              {selectedNode.kind === 'app' && (
                <button
                  type="button"
                  onClick={() => handleInspectSelectedApp(selectedNode)}
                  className="btn-ghost h-6 px-2 text-[11.5px]"
                >
                  <span>Inspect</span>
                  <ArrowUpRight size={12} />
                </button>
              )}
            </div>

            <h2
              className="text-[16px] font-semibold tracking-[-0.022em]"
              style={{ color: 'var(--text-primary)' }}
            >
              {selectedNode.kind === 'sybase_table' ? (
                <span className="font-mono">{selectedNode.name}</span>
              ) : (
                <>
                  <span className="font-mono">{selectedNode.code}</span> · {selectedNode.name}
                </>
              )}
            </h2>
            <p className="mt-1 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
              {selectedNode.subtitle}
            </p>

            <div className="mt-3.5 flex flex-col gap-2 text-[12px]">
              {impactQuery.data && (
                <div aria-label="Dependency impact">
                  <p>Reachable tables · {impactQuery.data.sharedTables.join(', ') || 'None'}</p>
                  <p>Affected apps · {impactQuery.data.blastRadiusApps.join(', ') || 'None in snapshot'}</p>
                </div>
              )}
              {impactQuery.isError && <p role="status">Impact unavailable. Refresh the snapshot to retry.</p>}
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-secondary)' }}>MCP Tool</span>
                <span
                  className="rounded-[5px] px-1.5 py-0.5 font-mono text-[11px]"
                  style={{
                    background: 'var(--accent-soft)',
                    color: 'var(--accent-text)',
                  }}
                >
                  {selectedNode.mcpTool}
                </span>
              </div>
              {selectedNode.kind !== 'sybase_table' && (
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--text-secondary)' }}>Shared Table</span>
                  <span
                    className="truncate font-mono text-[11.5px]"
                    style={{
                      color: selectedNode.sybaseLock ? 'var(--amber-text)' : 'var(--text-primary)',
                    }}
                  >
                    {selectedNode.sharedTable}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-secondary)' }}>Runtime Audit</span>
                <span
                  className="font-mono text-[11.5px] tabular-nums"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {selectedNode.runtimeAudit}
                </span>
              </div>
            </div>
          </div>

          {/* Connected Upstream / Downstream Nodes */}
          <div className="border-b px-4.5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                Connected Dependencies
              </span>
              <span
                className="font-mono text-[11px] tabular-nums"
                style={{ color: 'var(--text-tertiary)' }}
              >
                <NumberTicker value={upstreamLinks.length} duration={200} /> in ·{' '}
                <NumberTicker value={downstreamLinks.length} duration={200} /> out
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              {upstreamLinks.map(({ node, edge }) => (
                <LinkRow
                  key={`up-${edge.id}`}
                  direction="up"
                  node={node}
                  edge={edge}
                  onSelect={selectNode}
                />
              ))}

              {downstreamLinks.map(({ node, edge }) => (
                <LinkRow
                  key={`down-${edge.id}`}
                  direction="down"
                  node={node}
                  edge={edge}
                  onSelect={selectNode}
                />
              ))}

              {upstreamLinks.length === 0 && downstreamLinks.length === 0 && (
                <div
                  className="rounded-[5px] border px-3 py-2.5 text-[11.5px]"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  No edges match the active filter for this node.
                </div>
              )}
            </div>
          </div>

          {/* Fact Evidence Drilldown */}
          {isLiveGraph && (
            <div className="border-b px-4.5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span
                  className="text-[12px] font-semibold"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Source & Runtime Evidence
                </span>
                <span className="font-mono text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  {activeEvidence.length} / {evidenceQuery.data?.pages[0]?.total ?? '…'} records
                </span>
              </div>
              {evidenceQuery.isError && <p role="status">Evidence unavailable. Refresh the snapshot to retry.</p>}
              {evidenceQuery.isPending ? <p>Loading evidence…</p> : activeEvidence.length === 0 && !evidenceQuery.isError ? (
                <div
                  className="rounded-[5px] border px-3 py-2 text-[11.5px]"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  No statement-level evidence recorded for this node in snapshot {snapshotId}.
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {activeEvidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-[5px] border px-2.5 py-2 text-[11.5px]"
                      style={{
                        borderColor: 'var(--border-hairline)',
                        background: 'var(--bg-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span style={{ color: 'var(--text-primary)' }}>
                          {ev.op} · {ev.from} → {ev.to}
                        </span>
                        <span style={{ color: 'var(--text-tertiary)' }}>{ev.sourceKind}</span>
                      </div>
                      <div
                        className="mt-1 truncate font-mono text-[11px]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {ev.filePath}:L{ev.lineStart}
                        {ev.lineEnd !== ev.lineStart ? `-L${ev.lineEnd}` : ''}
                      </div>
                      {ev.detail && (
                        <div className="mt-1 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                          {ev.detail}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {evidenceQuery.hasNextPage && <button type="button" className="btn-ghost" disabled={evidenceQuery.isFetchingNextPage} onClick={() => void evidenceQuery.fetchNextPage()}>Load more evidence</button>}

          {/* OpenWiki Grounded Claims */}
          <div className="px-4.5 py-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                OpenWiki Grounded Claims
              </span>
              {activeClaims.length === 0 ? (
                <span className="font-mono text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  0 claims
                </span>
              ) : unverifiedCount > 0 ? (
                <span
                  className="inline-flex items-center gap-1 text-[11px] font-medium"
                  style={{ color: 'var(--amber-text)' }}
                >
                  <Warning size={12} weight="fill" color="var(--amber-text)" />
                  {unverifiedCount} awaiting verification
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1 text-[11px] font-medium"
                  style={{ color: 'var(--emerald-text)' }}
                >
                  <ShieldCheck size={12} weight="fill" color="var(--emerald-text)" />
                  {isLiveGraph ? 'SHA-256 Verified' : 'Reference fixture'}
                </span>
              )}
            </div>

            {activeClaims.length === 0 ? (
              <div
                className="mt-2.5 rounded-[5px] border px-3 py-2.5 text-[11.5px]"
                style={{
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-tertiary)',
                }}
              >
                {wikiQuery.isError ? 'Wiki unavailable. Refresh the snapshot to retry.' :
                  isLiveGraph && selectedNode.kind === 'app' && wikiQuery.isPending ? 'Loading claims…' :
                  'No grounded claims recorded for this node in the active snapshot.'}
              </div>
            ) : (
              <div
                className="mt-2.5 flex flex-col divide-y"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                {activeClaims.map((claim, idx) => (
                  <div
                    key={claim.id}
                    className="py-3 first:pt-1 last:pb-0"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      marginTop: idx === 0 ? 0 : 2,
                    }}
                  >
                    <p
                      className="mb-2 text-[12.5px] leading-[1.5] text-pretty"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {renderInlineCode(claim.text)}
                    </p>
                    <div
                      className="flex items-center justify-between gap-2 font-mono text-[11px]"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      <span className="truncate">
                        {claim.filePath}:L{claim.line}
                      </span>
                      <span
                        className="inline-flex shrink-0 items-center gap-1 tabular-nums"
                        style={{
                          color: claim.fresh ? 'var(--emerald-text)' : 'var(--amber-text)',
                        }}
                      >
                        {claim.fresh ? (
                          <Check size={11} weight="bold" color="var(--emerald-text)" />
                        ) : (
                          <ClockCounterClockwise
                            size={11}
                            weight="bold"
                            color="var(--amber-text)"
                          />
                        )}
                        {claim.sha256Short}
                      </span>
                    </div>
                    <div
                      className="mt-1 flex items-center justify-between text-[11px]"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      <span className="font-mono">{claim.mcpTool}</span>
                      {claim.fresh ? (
                        <span>Fresh · {claim.verifiedAt}</span>
                      ) : (
                        <span className="font-medium" style={{ color: 'var(--amber-text)' }}>
                          {claim.status ?? 'stale'} · {claim.verifiedAt}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </BlurCrossfade>
      </aside>
      </div>
    </section>
  );
}
