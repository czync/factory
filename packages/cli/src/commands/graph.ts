import { z } from 'zod';
import { buildFactoryAuthHeaders } from '../lib/derive.ts';

export interface GraphCommandOptions {
  server: string;
  local?: string;
  json?: boolean;
}

const ImpactResponseSchema = z.object({
  snapshotId: z.string().optional(),
  publishedAt: z.string().optional(),
  source: z.enum(['published_snapshot', 'reference_fixture']).optional(),
  node: z
    .object({
      id: z.string(),
      label: z.string(),
      subtitle: z.string(),
      kind: z.string(),
      wave: z.string(),
    })
    .nullable(),
  sharedTables: z.array(z.string()),
  blastRadiusApps: z.array(z.string()),
  directEdges: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      kind: z.string(),
      label: z.string(),
      ops: z.array(z.string()).optional(),
      statementCount: z.number().optional(),
      evidenceCount: z.number().optional(),
    }),
  ),
});

const WikiResponseSchema = z.object({
  snapshotId: z.string().optional(),
  source: z.enum(['published_snapshot', 'reference_fixture']).optional(),
  appId: z.string(),
  claimCount: z.number(),
  evidenceMode: z.enum(['verified', 'published_snapshot', 'reference_fixture']).optional(),
  claims: z.array(
    z.object({
      summary: z.string(),
      filePath: z.string(),
      line: z.number(),
      sha256Short: z.string(),
      status: z.enum(['fresh', 'stale', 'fixture', 'unverified']).optional(),
      verified: z.boolean().optional(),
      evidenceSource: z.string().optional(),
    }),
  ),
});

export async function runGraphCommand(nodeId: string, opts: GraphCommandOptions): Promise<void> {
  const base = opts.server.replace(/\/$/, '');
  const normalized = nodeId.trim();
  if (!/^[A-Z0-9][A-Z0-9_.:/-]{0,511}$/i.test(normalized)) {
    throw new Error(
      `Invalid nodeId "${nodeId}". Expected app, procedure, view, or Sybase table identifier.`,
    );
  }

  if (opts.local) {
    const { readBundle, toSnapshot } = await import('../../../scanner/contract.ts');
    const { graphImpact } = await import('../../../scanner/impact.ts');
    const bundle = readBundle(opts.local);
    const impact = graphImpact(normalized, toSnapshot(bundle));
    process.stdout.write(
      JSON.stringify(
        {
          ...impact,
          coverage: {
            scope: 'single_repo',
            repo: bundle.manifest.repo,
            commit: bundle.manifest.commit,
          },
        },
        null,
        2,
      ) + '\n',
    );
    if (!impact.node) {
      console.error(`Node "${normalized}" not found in CodeGraph snapshot.`);
      process.exitCode = 1;
    }
    return;
  }

  const headers = {
    Accept: 'application/json',
    ...buildFactoryAuthHeaders('read'),
  };

  let impactRes: Response;
  let wikiRes: Response | null = null;
  try {
    impactRes = await fetch(`${base}/api/graph/impact/${encodeURIComponent(normalized)}`, {
      redirect: 'manual',
      headers,
      signal: AbortSignal.timeout(2500),
    });
  } catch (err) {
    console.error(
      `\n[offline] Could not reach factory-server at ${base} (${err instanceof Error ? err.message : 'connection failed'}). Start it with \`pnpm server\` or \`factory server\`.\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (impactRes.status === 401 || impactRes.status === 403) {
    console.error(
      `\n[auth-error] factory-server returned HTTP ${impactRes.status} at ${base}. Set FACTORY_API_TOKEN to match server configuration.\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (impactRes.status >= 300 && impactRes.status < 400) {
    console.error(
      `\n[redirect-error] factory-server returned unexpected redirect HTTP ${impactRes.status} from ${base}/api/graph/impact/${normalized}.\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (!impactRes.ok) {
    console.error(
      `\n[server-error] factory-server returned HTTP ${impactRes.status} from ${base}/api/graph/impact/${normalized}.\n`,
    );
    process.exitCode = 1;
    return;
  }

  const impactContentType = (impactRes.headers.get('content-type') ?? '').toLowerCase();
  if (!impactContentType.includes('application/json')) {
    console.error(
      `\n[protocol-error] Expected JSON from ${base}/api/graph/impact/${normalized}, received "${impactContentType || 'missing'}".\n`,
    );
    process.exitCode = 1;
    return;
  }

  let impact: z.infer<typeof ImpactResponseSchema>;
  try {
    const raw: unknown = await impactRes.json();
    impact = ImpactResponseSchema.parse(raw);
    if (opts.json) {
      process.stdout.write(JSON.stringify(raw, null, 2) + '\n');
      if (!impact.node) {
        console.error(`Node "${normalized}" not found in CodeGraph snapshot.`);
        process.exitCode = 1;
      }
      return;
    }
  } catch (err) {
    console.error(
      `\n[protocol-error] Invalid CodeGraph JSON schema from ${base}: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exitCode = 1;
    return;
  }

  let wiki: z.infer<typeof WikiResponseSchema> | null = null;
  let wikiError: string | null = null;

  if (impact.node?.kind === 'app') {
    try {
      wikiRes = await fetch(`${base}/api/wiki/${encodeURIComponent(normalized)}`, {
        redirect: 'manual',
        headers,
        signal: AbortSignal.timeout(2500),
      });
    } catch (error) {
      wikiError = `[offline] OpenWiki request failed: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  if (wikiRes) {
    if (wikiRes.status === 401 || wikiRes.status === 403) {
      wikiError = `[auth-error] OpenWiki endpoint returned HTTP ${wikiRes.status} (${base}/api/wiki/${normalized}).`;
    } else if (wikiRes.status >= 300 && wikiRes.status < 400) {
      wikiError = `[redirect-error] OpenWiki endpoint returned unexpected redirect HTTP ${wikiRes.status} (${base}/api/wiki/${normalized}).`;
    } else if (!wikiRes.ok) {
      wikiError = `[server-error] OpenWiki endpoint returned HTTP ${wikiRes.status} (${base}/api/wiki/${normalized}); grounded claims unavailable.`;
    } else {
      const wikiContentType = (wikiRes.headers.get('content-type') ?? '').toLowerCase();
      if (!wikiContentType.includes('application/json')) {
        wikiError = `[protocol-error] Expected JSON from ${base}/api/wiki/${normalized}, received "${wikiContentType || 'missing'}".`;
      } else {
        try {
          wiki = WikiResponseSchema.parse(await wikiRes.json());
          if (impact.snapshotId && wiki.snapshotId && impact.snapshotId !== wiki.snapshotId) {
            wikiError = 'The graph changed while loading OpenWiki. Run the query again.';
          }
        } catch (err) {
          wikiError = `[protocol-error] Invalid OpenWiki JSON schema from ${base}/api/wiki/${normalized}: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
    }
  }

  const snapshotBadge = impact.snapshotId
    ? `${impact.source === 'published_snapshot' ? 'snapshot' : 'fixture'} ${impact.snapshotId}`
    : `live from ${base}`;
  console.log(`\nfactory graph · ${normalized} (${snapshotBadge})\n`);
  if (!impact.node) {
    console.error(`  Node "${normalized}" not found in CodeGraph snapshot.\n`);
    process.exitCode = 1;
    return;
  }

  console.log(
    `  Node:         ${impact.node.label} · ${impact.node.subtitle} (${impact.node.kind}, ${impact.node.wave})`,
  );
  console.log(
    `  Shared Locks: ${impact.sharedTables.length > 0 ? impact.sharedTables.join(', ') : 'None'}`,
  );
  console.log(
    `  Blast Radius: ${impact.blastRadiusApps.length > 0 ? impact.blastRadiusApps.join(', ') : 'Isolated'}`,
  );

  if (impact.directEdges.length > 0) {
    console.log('\n  Dependencies:');
    for (const edge of impact.directEdges) {
      const opsText = edge.ops && edge.ops.length > 0 ? ` (${edge.ops.join('/')})` : '';
      const countText = edge.statementCount !== undefined ? ` · ${edge.statementCount} stmts` : '';
      console.log(
        `    ${edge.from} -> ${edge.to}  [${edge.kind}]${opsText} ${edge.label}${countText}`,
      );
    }
  }

  if (wikiError) {
    console.error('\n  OpenWiki Grounded Claims: [INCOMPLETE]');
    console.error(`    ${wikiError}`);
    process.exitCode = 1;
  } else if (wiki && wiki.claims.length > 0) {
    const provenanceLabel =
      wiki.evidenceMode === 'verified'
        ? 'SHA-256 Verified'
        : wiki.evidenceMode === 'published_snapshot'
          ? 'Published Snapshot'
          : 'Reference Fixture';
    console.log(`\n  OpenWiki Grounded Claims (${provenanceLabel}):`);
    for (const claim of wiki.claims) {
      const badge = claim.verified ? 'verified' : (claim.status ?? 'fixture');
      console.log(`    • ${claim.summary}`);
      console.log(
        `      ${claim.filePath}:L${claim.line}  (sha256:${claim.sha256Short}, ${badge})`,
      );
    }
  } else if (impact.node.kind === 'app') {
    console.log(`\n  OpenWiki Grounded Claims: None recorded for ${normalized}.`);
  }
  console.log('');
}

export async function runGraphExportCommand(bundleDir: string): Promise<void> {
  const { readBundle, aggregateFacts } = await import('../../../scanner/contract.ts');
  const bundle = readBundle(bundleDir);
  const edges = aggregateFacts(
    bundle.facts.filter((fact) => !fact.status || fact.status === 'resolved'),
  );
  const evidence = new Map(bundle.evidence.map((record) => [record.id, record]));
  const links = edges.map((edge, key) => {
    const first = evidence.get(edge.evidenceIds?.[0] ?? '');
    return {
      source: edge.from,
      target: edge.to,
      key,
      relation: edge.ops?.join('/') ?? edge.label,
      confidence: 'EXTRACTED',
      source_file: first?.filePath,
      source_location: first && 'L' + first.lineStart,
      condition: edge.condition,
      evidence_ids: edge.evidenceIds,
      statement_count: edge.statementCount,
    };
  });
  const nodes = bundle.entities.map(({ id, label, kind }) => ({
    id,
    label,
    kind,
    file_type: kind === 'program' ? 'code' : 'concept',
  }));
  process.stdout.write(
    JSON.stringify({
      directed: true,
      multigraph: true,
      graph: {
        schema_version: 1,
        snapshotId: bundle.manifest.snapshotId,
        appId: bundle.manifest.appId,
      },
      nodes,
      links,
    }) + '\n',
  );
}
