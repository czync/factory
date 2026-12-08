import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { animate, motion, useReducedMotion } from 'motion/react';
import {
  ArrowCounterClockwise,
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
import { SelectField } from '@/components/ui/Primitives';
import { BlurCrossfade } from '@/components/uipros/blur-crossfade';
import { NumberTicker } from '@/components/uipros/number-ticker';
import { SegmentedControl } from '@/components/uipros/segmented-control-clean';
import { Loading, Skeleton } from '@/components/uipros/skeleton-clean';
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

interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Fitted tight around node bounds (x: 34..824, y: 44..414) + 24px breathing margin
const BASE_VIEWBOX: ViewBox = {
  x: 10,
  y: 20,
  w: 838,
  h: 418,
};

const ZOOM_MIN = 0.7;
const ZOOM_MAX = 1.35;
const ZOOM_STEP = 0.15;
const VIEW_PAD = 48;

function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function clampViewBox(view: ViewBox, base: ViewBox): ViewBox {
  const minX = base.x - VIEW_PAD;
  const minY = base.y - VIEW_PAD;
  const maxX = base.x + base.w + VIEW_PAD;
  const maxY = base.y + base.h + VIEW_PAD;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const x =
    view.w >= spanX ? minX + (spanX - view.w) / 2 : clampNumber(view.x, minX, Math.max(minX, maxX - view.w));
  const y =
    view.h >= spanY ? minY + (spanY - view.h) / 2 : clampNumber(view.y, minY, Math.max(minY, maxY - view.h));
  return { x, y, w: view.w, h: view.h };
}

function zoomAround(current: ViewBox, nextZoom: number, anchorX: number, anchorY: number, base: ViewBox): ViewBox {
  const zoom = clampNumber(nextZoom, ZOOM_MIN, ZOOM_MAX);
  const w = base.w / zoom;
  const h = base.h / zoom;
  const rx = current.w === 0 ? 0.5 : (anchorX - current.x) / current.w;
  const ry = current.h === 0 ? 0.5 : (anchorY - current.y) / current.h;
  return clampViewBox({ x: anchorX - rx * w, y: anchorY - ry * h, w, h }, base);
}

function nodeAnchor(node: CodeGraphNode | undefined, base: ViewBox) {
  if (!node) return { x: base.x + base.w / 2, y: base.y + base.h / 2 };
  return { x: node.x + node.width / 2, y: node.y + node.height / 2 };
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

function edgeGeometry(source: CodeGraphNode, target: CodeGraphNode) {
  const sx = source.x + source.width;
  const sy = source.y + source.height / 2;
  const tx = target.x;
  const ty = target.y + target.height / 2;
  const dx = Math.max(48, (tx - sx) * 0.5);
  const c1x = sx + dx;
  const c1y = sy;
  const c2x = tx - dx;
  const c2y = ty;
  const t = 0.5;
  const u = 1 - t;
  return {
    d: `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${tx} ${ty}`,
    mx: u * u * u * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * tx,
    my: u * u * u * sy + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ty,
  };
}

function edgeVerb(edge: CodeGraphEdge): string {
  for (const raw of edge.ops ?? []) {
    const op = raw.toLowerCase();
    if (op.includes('lock')) return 'Shared Lock';
    if (op.startsWith('read') || op === 'select') return 'Reads';
    if (op.startsWith('write') || op === 'insert' || op === 'update' || op === 'delete') return 'Writes';
  }
  const stripped = edge.label.replace(/^\[[^\]]+\]\s*/, '');
  const head = stripped.split(/[\s·]/)[0]?.toLowerCase() ?? '';
  if (head === 'writes' || head === 'write') return 'Writes';
  if (head === 'reads' || head === 'read') return 'Reads';
  if (head === 'bcp') return 'Loads';
  if (head === 'dms') return 'Replicates';
  if (head === 'form') return 'Joins';
  if (/gate/.test(stripped.toLowerCase())) return 'Gates';
  if (/trigger/.test(stripped.toLowerCase())) return 'Triggers';
  if (edge.sybaseLock && edge.kind === 'blast_radius') return 'Shared Lock';
  if (edge.kind === 'extracted') return 'Extracted';
  if (edge.kind === 'runtime_audit') return 'Audits';
  return 'Links';
}

function verbPillWidth(label: string) {
  return Math.max(46, Math.round(label.length * 6.3 + 16));
}

function findGraphNode(nodes: readonly CodeGraphNode[], key: string | null | undefined) {
  if (!key) return undefined;
  const target = key.toUpperCase();
  return nodes.find(
    (node) =>
      node.id.toUpperCase() === target ||
      node.code.toUpperCase() === target ||
      node.name.toUpperCase() === target,
  );
}

function joinStatus(parts: Array<string | false | null | undefined>) {
  return parts.filter((part): part is string => Boolean(part)).join(' · ');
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
      className="card-link-row flex w-full cursor-pointer items-center justify-between rounded-[3px] px-2.5 py-2 text-left"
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
        className="ml-2 shrink-0 rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium"
        style={{ color: badge.color, background: badge.background }}
      >
        {badge.label}
      </span>
    </button>
  );
}

export function CodeGraphPage() {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const search = useSearch({ from: '/codegraph' });
  const navigate = useNavigate({ from: '/codegraph' });
  const {
    units,
    onboardingApps,
    decisionQueue,
    smeGroups,
    openInspector,
    selectedCodeGraphNodeId: selectedNodeId,
    setSelectedCodeGraphNodeId: setSelectedNodeId,
    setSelectedOnboardingAppId,
    setActiveSignoffTab,
  } = useFactory();

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [filter, setFilter] = useState<DependencyFilter>('all');
  const [zoom, setZoom] = useState<number>(1);
  const [vb, setVb] = useState<ViewBox>(() => ({ ...BASE_VIEWBOX }));
  const [isPanning, setIsPanning] = useState(false);
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const [newlyHighlightedEdges, setNewlyHighlightedEdges] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const vbRef = useRef(vb);
  const zoomRef = useRef(zoom);
  const baseViewBoxRef = useRef<ViewBox>(BASE_VIEWBOX);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const nodeRefs = useRef<Array<SVGGElement | null>>([]);
  const refreshTimerRef = useRef<number | null>(null);
  const zoomAnimRef = useRef<ReturnType<typeof animate> | null>(null);
  const cameraEpochRef = useRef(0);
  const panSessionRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    origin: ViewBox;
  } | null>(null);
  const adoptedSearchRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
      zoomAnimRef.current?.stop();
    };
  }, []);

  // Live factory-server /api/graph query — never backfill demo nodes/edges when server responds
  const graphQuery = useQuery({
    queryKey: factoryQueryKeys.graph,
    queryFn: fetchGraph,
    retry: false,
  });

  const isLiveGraph = Boolean(graphQuery.data);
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

  const baseKey = `${baseViewBox.x}|${baseViewBox.y}|${baseViewBox.w}|${baseViewBox.h}`;
  const [trackedBaseKey, setTrackedBaseKey] = useState(baseKey);
  if (trackedBaseKey !== baseKey) {
    setTrackedBaseKey(baseKey);
    setZoom(1);
    setVb({ ...baseViewBox });
  }

  useEffect(() => {
    vbRef.current = vb;
  }, [vb]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    cameraEpochRef.current += 1;
    zoomAnimRef.current?.stop();
    baseViewBoxRef.current = baseViewBox;
  }, [baseKey, baseViewBox]);

  const commitView = (next: ViewBox) => {
    vbRef.current = next;
    setVb(next);
  };

  const animateViewTo = (next: ViewBox) => {
    zoomAnimRef.current?.stop();
    if (prefersReducedMotion) {
      commitView(next);
      return;
    }
    const epoch = cameraEpochRef.current;
    const from = vbRef.current;
    const controls = animate(0, 1, {
      ...SPRING_INDICATOR,
      onUpdate: (t) => {
        if (cameraEpochRef.current !== epoch) return;
        commitView({
          x: from.x + (next.x - from.x) * t,
          y: from.y + (next.y - from.y) * t,
          w: from.w + (next.w - from.w) * t,
          h: from.h + (next.h - from.h) * t,
        });
      },
    });
    zoomAnimRef.current = controls;
  };

  const nodeMap = useMemo(() => {
    const map = new Map<string, CodeGraphNode>();
    for (const node of graphNodes) {
      map.set(node.id, node);
    }
    return map;
  }, [graphNodes]);

  const selectedNode = useMemo(
    () => findGraphNode(graphNodes, selectedNodeId) ?? graphNodes[0],
    [graphNodes, selectedNodeId],
  );

  useEffect(() => {
    const resolved = search.node ? findGraphNode(graphNodes, search.node) : undefined;
    if (search.node && !resolved && (graphQuery.isPending || graphQuery.isFetching)) return;

    if (resolved && adoptedSearchRef.current !== search.node) {
      adoptedSearchRef.current = search.node ?? null;
      if (resolved.id !== selectedNodeId) {
        setSelectedNodeId(resolved.id);
        return;
      }
    }

    if (!selectedNode) return;
    if (search.node === selectedNode.id) {
      adoptedSearchRef.current = search.node;
      return;
    }
    adoptedSearchRef.current = selectedNode.id;
    void navigate({
      search: (prev) => ({ ...prev, node: selectedNode.id }),
      replace: true,
    });
  }, [
    search.node,
    selectedNode,
    selectedNodeId,
    graphNodes,
    graphQuery.isPending,
    graphQuery.isFetching,
    navigate,
    setSelectedNodeId,
  ]);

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

  const isSnapshotBusy =
    isManualRefreshing || graphQuery.isFetching || impactQuery.isFetching;

  const traversableNodes = useMemo(
    () => (filter === 'sybase-only' ? graphNodes.filter((node) => node.sybaseLock) : graphNodes),
    [filter, graphNodes],
  );

  const { upstreamLinks, downstreamLinks } = useMemo(
    () => computeNeighborhood(selectedNode, visibleEdges, nodeMap),
    [selectedNode, visibleEdges, nodeMap],
  );

  const canvasAnchorNode = useMemo(() => {
    const previewId = hoveredNodeId ?? focusedNodeId;
    if (previewId) return nodeMap.get(previewId) ?? selectedNode;
    return selectedNode;
  }, [hoveredNodeId, focusedNodeId, nodeMap, selectedNode]);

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
    void navigate({
      search: (prev) => ({ ...prev, node: nodeId }),
      replace: true,
    });
  };

  const handleFilterChange = (nextFilter: DependencyFilter) => {
    updateEdgeDrawIn(hoveredNodeId ?? focusedNodeId ?? selectedNodeId, nextFilter);
    setFilter(nextFilter);
  };

  const resolveUnit = (node: CodeGraphNode) =>
    units.find(
      (unit) =>
        unit.id === node.code ||
        unit.code === node.code ||
        unit.appId === node.code ||
        unit.id === node.id ||
        unit.slug === node.name,
    ) ?? null;

  const handleInspectSelectedApp = (node: CodeGraphNode) => {
    const matchedUnit = resolveUnit(node);
    if (!matchedUnit) return;
    openInspector(matchedUnit.id, 'deps');
  };

  const openInOnboarding = (appId: string) => {
    setSelectedOnboardingAppId(appId);
    void navigate({ to: '/onboarding', search: { app: appId } });
  };

  const resolveInSignOff = (itemId: string) => {
    setActiveSignoffTab('signoff');
    void navigate({ to: '/signoff', search: { tab: 'signoff', item: itemId } });
  };

  const sybaseEdgeCount = useMemo(
    () => allEdges.filter((edge) => edge.sybaseLock).length,
    [allEdges],
  );

  const applyZoom = (nextZoom: number, anchorX: number, anchorY: number) => {
    const clamped = clampNumber(Number(nextZoom.toFixed(2)), ZOOM_MIN, ZOOM_MAX);
    if (clamped === zoomRef.current) return;
    zoomRef.current = clamped;
    setZoom(clamped);
    animateViewTo(zoomAround(vbRef.current, clamped, anchorX, anchorY, baseViewBoxRef.current));
  };

  const handleZoomIn = () => {
    const anchor = nodeAnchor(selectedNode, baseViewBox);
    applyZoom(zoomRef.current + ZOOM_STEP, anchor.x, anchor.y);
  };
  const handleZoomOut = () => {
    const anchor = nodeAnchor(selectedNode, baseViewBox);
    applyZoom(zoomRef.current - ZOOM_STEP, anchor.x, anchor.y);
  };
  const handleResetView = () => {
    zoomRef.current = 1;
    setZoom(1);
    animateViewTo({ ...baseViewBox });
  };

  const refreshSnapshot = async () => {
    setIsManualRefreshing(true);
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    const minVisualSweep = new Promise<void>((resolve) => {
      refreshTimerRef.current = window.setTimeout(resolve, prefersReducedMotion ? 80 : 420);
    });
    try {
      const [refreshed] = await Promise.all([graphQuery.refetch(), minVisualSweep]);
      if (refreshed.data?.snapshotId === snapshotId && isLiveGraph) {
        void impactQuery.refetch();
        void evidenceQuery.refetch();
        if (selectedNode?.kind === 'app') void wikiQuery.refetch();
      }
    } finally {
      setIsManualRefreshing(false);
    }
  };

  const handleNodeKeyDown = (event: React.KeyboardEvent<SVGGElement>, nodeId: string) => {
    const order = traversableNodes;
    if (order.length === 0) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectNode(nodeId);
      return;
    }
    const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
    const backward = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
    if (!forward && !backward) return;
    event.preventDefault();
    const current = order.findIndex((node) => node.id === nodeId);
    const nextIndex =
      current === -1 ? 0 : (current + (forward ? 1 : -1) + order.length) % order.length;
    const next = order[nextIndex];
    if (!next) return;
    const domIndex = graphNodes.findIndex((node) => node.id === next.id);
    nodeRefs.current[domIndex]?.focus();
  };

  const endPan = (event: React.PointerEvent<SVGSVGElement>) => {
    if (panSessionRef.current?.pointerId !== event.pointerId) return;
    panSessionRef.current = null;
    setIsPanning(false);
  };

  const onCanvasPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('[data-graph-node]')) return;
    zoomAnimRef.current?.stop();
    event.currentTarget.setPointerCapture(event.pointerId);
    panSessionRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      origin: vbRef.current,
    };
    setIsPanning(true);
  };

  const onCanvasPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const session = panSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dx = ((event.clientX - session.x) / rect.width) * session.origin.w;
    const dy = ((event.clientY - session.y) / rect.height) * session.origin.h;
    commitView(
      clampViewBox(
        {
          x: session.origin.x - dx,
          y: session.origin.y - dy,
          w: session.origin.w,
          h: session.origin.h,
        },
        baseViewBoxRef.current,
      ),
    );
  };

  const canvasReady = Boolean(selectedNode);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      zoomAnimRef.current?.stop();
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const current = vbRef.current;
      const anchorX = current.x + ((event.clientX - rect.left) / rect.width) * current.w;
      const anchorY = current.y + ((event.clientY - rect.top) / rect.height) * current.h;
      const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      const nextZoom = clampNumber(
        Number((zoomRef.current * Math.exp(-pixels * 0.002)).toFixed(3)),
        ZOOM_MIN,
        ZOOM_MAX,
      );
      if (nextZoom === zoomRef.current) return;
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
      commitView(zoomAround(current, nextZoom, anchorX, anchorY, baseViewBoxRef.current));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [canvasReady]);

  const liveStatus = joinStatus([
    isSnapshotBusy && 'Refreshing graph snapshot',
    Boolean(isLiveGraph && selectedNode && evidenceQuery.isPending) && 'Loading statement-level evidence',
    Boolean(isLiveGraph && selectedNode?.kind === 'app' && wikiQuery.isFetching) &&
      'Loading grounded claims',
    graphQuery.isRefetchError && 'Refresh failed · showing previous snapshot',
    impactQuery.isError && 'Impact unavailable. Refresh the snapshot to retry.',
    evidenceQuery.isError && 'Evidence unavailable. Refresh the snapshot to retry.',
    wikiQuery.isError && 'Wiki unavailable. Refresh the snapshot to retry.',
  ]);

  if (!selectedNode) {
    return (
      <section className="field-page" aria-label="Empty CodeGraph Snapshot">
        <div className="p-8 max-w-xl">
          <div className="mb-1.5 font-mono-tabular text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
            {isLiveGraph ? 'Live graph' : 'Local snapshot · static dependency map'}
          </div>
          <h1 className="field-h1">Published snapshot has 0 nodes</h1>
          <p className="field-lead">
            No entities or dependency edges are present in this snapshot. Run{' '}
            <code className="font-mono-tabular">factory scan --push</code> or ingest a fact bundle
            to populate the ledger.
          </p>
          <button
            type="button"
            className="btn-secondary mt-4"
            disabled={graphQuery.isFetching || isManualRefreshing}
            onClick={() => void refreshSnapshot()}
          >
            <ArrowsClockwise
              size={14}
              className={graphQuery.isFetching || isManualRefreshing ? 'animate-spin' : undefined}
            />
            <span>Refresh snapshot</span>
          </button>
          {liveStatus ? (
            <Loading label={liveStatus} immediate className="mt-3 text-[12px]">
              <span style={{ color: 'var(--text-secondary)' }}>{liveStatus}</span>
            </Loading>
          ) : null}
        </div>
      </section>
    );
  }

  const unverifiedCount = activeClaims.filter((c) => !c.fresh).length;
  const activeEvidence = isLiveGraph ? (evidenceQuery.data?.pages.flatMap((page) => page.items) ?? []) : [];
  const sybaseTableNodes = graphNodes.filter((n) => n.kind === 'sybase_table');
  const nodeSelectOptions = graphNodes.map((node) => ({
    value: node.id,
    label: node.kind === 'sybase_table' ? node.name : `${node.code} · ${node.name}`,
  }));
  const graphLead = isLiveGraph ? 'Live graph' : 'Local snapshot · static dependency map';
  const rovingNodeId = traversableNodes.some((node) => node.id === (focusedNodeId ?? selectedNode.id))
    ? (focusedNodeId ?? selectedNode.id)
    : traversableNodes[0]?.id;
  const matchedUnit = resolveUnit(selectedNode);
  const matchedOnboarding =
    onboardingApps.find((app) => app.id === selectedNode.code || app.name === selectedNode.name) ?? null;
  const signoffItemId = (() => {
    const ids = new Set(
      [selectedNode.id, selectedNode.code, matchedUnit?.id, matchedUnit?.code].filter(
        (id): id is string => Boolean(id),
      ),
    );
    const decision = decisionQueue.find(
      (item) => item.status === 'PENDING' && (ids.has(item.unitId) || ids.has(item.unitCode)),
    );
    if (decision) return decision.id;
    const group = smeGroups.find(
      (entry) => ids.has(entry.unitId) && entry.rules.some((rule) => rule.status === 'PENDING'),
    );
    return group?.id ?? null;
  })();

  return (
    <section className="field-page" aria-label="CodeGraph and OpenWiki Inspector">
      {/* Architectural Header Band */}
      <header className="field-header-band">
        <div>
          <h1 className="field-h1">
            <span>CodeGraph</span>
            <span className="field-h1-sub font-mono-tabular">
              {selectedNode.kind === 'sybase_table' ? selectedNode.name : selectedNode.code}
            </span>
          </h1>
          <p className="field-lead">
            {graphLead} · {graphNodes.length} entities · {allEdges.length} edges · {sybaseEdgeCount}{' '}
            Sybase lock edges · {selectedNode.runtimeAudit}
          </p>
        </div>

        <div className="field-actions">
          <SelectField
            ariaLabel="Select graph node"
            value={selectedNode.id}
            onChange={selectNode}
            options={nodeSelectOptions}
            mono
            size="md"
            className="w-[292px] max-w-full"
          />

          {/* Unified 34px Zoom & Reset Control Group */}
          <div
            className="inline-flex h-[34px] items-center rounded-[3px] border overflow-hidden"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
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
              className="inline-flex h-full min-w-[46px] items-center justify-center border-x px-2 font-mono-tabular text-[12px]"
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
              onClick={handleResetView}
              aria-label="Reset view"
              title="Reset zoom and pan"
              className="inline-flex h-full items-center gap-1.5 border-0 border-l bg-transparent px-2.5 text-[12.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            >
              <ArrowCounterClockwise size={13} />
              <span>Reset View</span>
            </button>
          </div>

          <button
            type="button"
            className="btn-secondary"
            disabled={graphQuery.isFetching || isManualRefreshing}
            onClick={() => void refreshSnapshot()}
          >
            <ArrowsClockwise
              size={14}
              className={graphQuery.isFetching || isManualRefreshing ? 'animate-spin' : undefined}
            />
            <span>Refresh Data</span>
          </button>

          {selectedNode.kind === 'app' && matchedUnit && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => handleInspectSelectedApp(selectedNode)}
            >
              <span>Inspect {selectedNode.code}</span>
              <ArrowUpRight size={14} weight="bold" />
            </button>
          )}
        </div>
      </header>

      {/* Filter & Sybase Quick-Jump Sub-bar */}
      <div className="field-subbar">
        <div className="min-w-0">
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

        <div className="flex flex-wrap items-center gap-2 py-2">
          {liveStatus ? (
            <Loading label={liveStatus} immediate className="text-[12px]">
              <span
                style={{
                  color: /failed|unavailable/i.test(liveStatus)
                    ? 'var(--rose-text)'
                    : 'var(--text-secondary)',
                }}
              >
                {liveStatus}
              </span>
            </Loading>
          ) : null}
          {sybaseTableNodes.length > 0 && (
            <div className="flex items-center gap-1.5">
              <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                Shared locks:
              </span>
              {sybaseTableNodes.map((tbl) => {
                const isSelectedTable = selectedNode.id === tbl.id;
                return (
                  <button
                    key={tbl.id}
                    type="button"
                    onClick={() => selectNode(tbl.id)}
                    data-active={isSelectedTable || undefined}
                    className="chip h-6 px-2 font-mono-tabular text-[11.5px] cursor-pointer"
                  >
                    {tbl.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Edge-to-Edge Split Architectural Canvas + Right Entity Inspector */}
      <div className="grid min-h-[580px] flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_396px]">
        {/* Left Interactive SVG CodeGraph Canvas */}
        <div
          className="relative flex min-h-[460px] items-center justify-center overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-paper)',
            backgroundImage: 'radial-gradient(var(--graph-grid) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          <div className="flex h-full w-full items-center justify-center overflow-hidden">
            <svg
              ref={svgRef}
              viewBox={`${vb.x.toFixed(1)} ${vb.y.toFixed(1)} ${vb.w.toFixed(1)} ${vb.h.toFixed(1)}`}
              className="h-full min-h-[460px] w-full touch-none select-none"
              role="group"
              aria-label="Application and Sybase dependency graph"
              onPointerDown={onCanvasPointerDown}
              onPointerMove={onCanvasPointerMove}
              onPointerUp={endPan}
              onPointerCancel={endPan}
              style={{ cursor: isPanning ? 'grabbing' : 'grab' }}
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
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--vermilion)" />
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
                    ? 'var(--vermilion)'
                    : isDirectSelected
                      ? 'var(--accent)'
                      : 'var(--vermilion)'
                  : 'var(--graph-edge)';

                const markerEnd = isHighlighted
                  ? isBlast
                    ? 'url(#arrow-amber)'
                    : isDirectSelected
                      ? 'url(#arrow-accent)'
                      : 'url(#arrow-amber)'
                  : 'url(#arrow-default)';

                const shouldDrawIn =
                  !isBlast &&
                  isHighlighted &&
                  newlyHighlightedEdges.has(edge.id) &&
                  !prefersReducedMotion;
                const geometry = edgeGeometry(source, target);
                const verb = edgeVerb(edge);
                const pillWidth = verbPillWidth(verb);

                return (
                  <g key={shouldDrawIn ? `${edge.id}-${canvasAnchorNode?.id ?? ''}` : edge.id}>
                    <motion.path
                      d={geometry.d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={isHighlighted ? 2 : 1.25}
                      strokeDasharray={isBlast ? '5 4' : undefined}
                      markerEnd={markerEnd}
                      initial={
                        isBlast
                          ? false
                          : shouldDrawIn
                            ? { pathLength: 0, opacity: 0.4 }
                            : false
                      }
                      animate={
                        isBlast
                          ? { opacity: isHighlighted ? 1 : 0.35 }
                          : { pathLength: 1, opacity: isHighlighted ? 1 : 0.35 }
                      }
                      transition={
                        shouldDrawIn
                          ? { duration: 0.24, ease: EASE_CALM }
                          : { duration: 0.14, ease: EASE_CALM }
                      }
                    />
                    {isDirectSelected && (
                      <g
                        transform={`translate(${geometry.mx}, ${geometry.my})`}
                        pointerEvents="none"
                      >
                        <rect
                          x={-pillWidth / 2}
                          y={-9}
                          width={pillWidth}
                          height={18}
                          rx={9}
                          fill="var(--bg-surface)"
                          stroke={isBlast ? 'var(--vermilion)' : 'var(--border-strong)'}
                          strokeWidth={1}
                        />
                        <text
                          textAnchor="middle"
                          y={3.5}
                          fill="var(--text-primary)"
                          fontFamily="var(--font-sans)"
                          fontSize={10}
                          fontWeight={600}
                        >
                          {verb}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Crisp Architectural Node Plates */}
              {graphNodes.map((node, idx) => {
                const isSelected = node.id === selectedNode.id;
                const isHovered = hoveredNodeId === node.id;
                const isFocused = focusedNodeId === node.id;
                const isInBlast = connectedNodeIds.has(node.id);
                const isDimmedByFilter = filter === 'sybase-only' && !node.sybaseLock;
                const isDbNode = node.kind === 'sybase_table';

                const strokeColor = isSelected
                  ? 'var(--text-primary)'
                  : isHovered
                    ? 'var(--border-ink)'
                    : isDbNode && isInBlast
                      ? 'var(--vermilion)'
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
                    data-graph-node=""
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
                        updateEdgeDrawIn(focusedNodeId ?? selectedNodeId, filter);
                      }
                      setHoveredNodeId((curr) => (curr === node.id ? null : curr));
                    }}
                    onFocus={() => {
                      updateEdgeDrawIn(node.id, filter);
                      setFocusedNodeId(node.id);
                    }}
                    onBlur={() => setFocusedNodeId((curr) => (curr === node.id ? null : curr))}
                    role="button"
                    tabIndex={isDimmedByFilter ? -1 : node.id === rovingNodeId ? 0 : -1}
                    aria-pressed={isSelected}
                    aria-label={`${node.code} ${node.name}`}
                    onKeyDown={(event) => handleNodeKeyDown(event, node.id)}
                    className="outline-none"
                    style={{
                      cursor: 'pointer',
                      opacity: isDimmedByFilter ? 0.35 : 1,
                      transition: 'opacity 140ms var(--ease-calm)',
                    }}
                  >
                    {isSelected && (
                      <rect
                        x={-6}
                        y={-6}
                        width={node.width + 12}
                        height={node.height + 12}
                        rx={7}
                        fill="var(--text-primary)"
                        opacity={0.08}
                      />
                    )}
                    {isFocused && (
                      <rect
                        x={-3}
                        y={-3}
                        width={node.width + 6}
                        height={node.height + 6}
                        rx={4}
                        fill="none"
                        stroke="var(--accent)"
                        strokeWidth={2}
                        strokeDasharray="4 2"
                      />
                    )}

                    <rect
                      width={node.width}
                      height={node.height}
                      rx={3}
                      fill="var(--graph-node-bg)"
                      stroke={strokeColor}
                      strokeWidth={isSelected ? 2 : 1.1}
                    />
                    {isSelected && (
                      <rect
                        x={0}
                        y={8}
                        width={3}
                        height={node.height - 16}
                        rx={1}
                        fill="var(--text-primary)"
                      />
                    )}

                    {isDbNode ? (
                      <>
                        <text
                          x={14}
                          y={25}
                          fill={isInBlast ? 'var(--rose-text)' : 'var(--text-tertiary)'}
                          fontFamily="var(--font-sans)"
                          fontSize={11}
                          fontWeight={600}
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
            className="absolute bottom-4 left-6 flex items-center gap-4 rounded-[3px] border px-3 py-1.5 text-[11.5px]"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
          >
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3.5" style={{ background: 'var(--accent)' }} />
              Direct
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="inline-block h-0.5 w-3.5"
                style={{ borderTop: '2px dashed var(--vermilion)' }}
              />
              Blast Radius
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3.5" style={{ background: 'var(--graph-edge)' }} />
              Extracted
            </span>
          </div>
        </div>

        {/* Right 396px Flush Entity Inspector Pane */}
        <aside
          className="flex flex-col min-h-0 overflow-y-auto border-t lg:border-t-0 lg:border-l"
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
                  className="inline-flex items-center gap-1.5 rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium"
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

              {(matchedOnboarding || signoffItemId) && (
                <div className="flex flex-wrap items-center justify-end gap-1">
                  {matchedOnboarding && (
                    <button
                      type="button"
                      onClick={() => openInOnboarding(matchedOnboarding.id)}
                      className="btn-ghost h-6 px-2 text-[11.5px]"
                    >
                      Open in Onboarding →
                    </button>
                  )}
                  {signoffItemId && (
                    <button
                      type="button"
                      onClick={() => resolveInSignOff(signoffItemId)}
                      className="btn-ghost h-6 px-2 text-[11.5px]"
                    >
                      Resolve in Sign-Off →
                    </button>
                  )}
                </div>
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
              {impactQuery.isError && <p>Impact unavailable. Refresh the snapshot to retry.</p>}
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-secondary)' }}>MCP Tool</span>
                <span
                  className="rounded-[2px] px-1.5 py-0.5 font-mono text-[11px]"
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

            {isSnapshotBusy ? (
              <div className="flex flex-col gap-2" aria-hidden="true">
                {[82, 74].map((w, i) => (
                  <div
                    key={i}
                    className="rounded-[3px] border px-2.5 py-2.5 flex items-center justify-between gap-3"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      background: 'var(--bg-paper)',
                    }}
                  >
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <Skeleton width={`${w}%`} height={11} radius={2} />
                      <Skeleton width="55%" height={9} radius={2} />
                    </div>
                    <Skeleton width={68} height={18} radius={2} />
                  </div>
                ))}
              </div>
            ) : (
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
                    className="rounded-[3px] border px-3 py-2.5 text-[11.5px]"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-tertiary)',
                    }}
                  >
                    No edges match the active filter for this node.
                  </div>
                )}
              </div>
            )}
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
              {evidenceQuery.isError && <p>Evidence unavailable. Refresh the snapshot to retry.</p>}
              {isLiveGraph && evidenceQuery.isPending ? (
                <div className="flex flex-col gap-2" aria-hidden="true">
                  {[0, 1].map((i) => (
                    <div
                      key={i}
                      className="rounded-[3px] border px-2.5 py-2.5 space-y-2"
                      style={{
                        borderColor: 'var(--border-hairline)',
                        background: 'var(--bg-subtle)',
                      }}
                    >
                      <div className="flex justify-between gap-2">
                        <Skeleton width={140} height={10} radius={2} />
                        <Skeleton width={48} height={10} radius={2} />
                      </div>
                      <Skeleton width="78%" height={10} radius={2} />
                    </div>
                  ))}
                </div>
              ) : activeEvidence.length === 0 && !evidenceQuery.isError ? (
                <div
                  className="rounded-[3px] border px-3 py-2 text-[11.5px]"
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
                      className="rounded-[3px] border px-2.5 py-2 text-[11.5px]"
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
                  {isLiveGraph ? 'SHA-256 Verified' : 'Local snapshot'}
                </span>
              )}
            </div>

            {isManualRefreshing ||
            graphQuery.isFetching ||
            (isLiveGraph && selectedNode.kind === 'app' && wikiQuery.isFetching) ? (
              <div className="mt-3 space-y-4" aria-hidden="true">
                {[0, 1].map((i) => (
                  <div
                    key={i}
                    className="space-y-2 pb-3"
                    style={{ borderBottom: i === 0 ? '1px solid var(--border-hairline)' : 'none' }}
                  >
                    <Skeleton line width="95%" height={11} radius={2} />
                    <Skeleton line width="74%" height={11} radius={2} />
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <Skeleton width={132} height={10} radius={2} />
                      <Skeleton width={52} height={10} radius={2} />
                    </div>
                  </div>
                ))}
              </div>
            ) : activeClaims.length === 0 ? (
              <div
                className="mt-2.5 rounded-[3px] border px-3 py-2.5 text-[11.5px]"
                style={{
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-tertiary)',
                }}
              >
                {wikiQuery.isError
                  ? 'Wiki unavailable. Refresh the snapshot to retry.'
                  : 'No grounded claims recorded for this node in the active snapshot.'}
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
