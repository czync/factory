import { spawn } from 'node:child_process';
import { constants as osConstants } from 'node:os';
import { resolve } from 'node:path';
import { Command, InvalidArgumentError, Option } from 'commander';
import manifest from '../../agent-kit/manifest.json' with { type: 'json' };
import { MCP_TOOL_COUNT } from '../../shared/mcp.ts';
import { runBatchPrCommand } from './commands/batchPr.ts';
import { runGraphCommand, runGraphExportCommand } from './commands/graph.ts';
import {
  runKitPlaybookCommand,
  runKitPrincipleCommand,
  runKitSyncCommand,
} from './commands/kitSync.ts';
import { registerHarnessCommands } from './commands/harness.ts';
import { runOnboardCommand } from './commands/onboard.ts';
import { runScanCommand } from './commands/scan.ts';
import { runStatusCommand } from './commands/status.ts';
import { runVerifyCommand } from './commands/verify.ts';
import { REPO_ROOT } from './lib/derive.ts';
import {
  runFromHarCommand,
  runInspectFormCommand,
  runRecordPortalCommand,
} from './lib/recorder.ts';
import {
  runBookmarkletCommand,
  runBookmarkletRecorderCommand,
  runPrefillUrlCommand,
} from './lib/zeroCdp.ts';

const DEFAULT_SERVER = process.env.FACTORY_SERVER_URL ?? 'http://127.0.0.1:4310';

function parsePortString(value: string): string {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new InvalidArgumentError(`Port "${value}" must be an integer between 1 and 65535.`);
  }
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new InvalidArgumentError(`Port "${value}" must be between 1 and 65535.`);
  }
  return String(num);
}

function parseHttpServerUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new InvalidArgumentError(`Invalid server URL "${value}".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new InvalidArgumentError(`Server URL "${value}" must use http:// or https://.`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new InvalidArgumentError(
      'Server URL must be a base URL without credentials, query, or fragment.',
    );
  }
  return parsed.href.replace(/\/$/, '');
}

function cdpPortOption(): Option {
  return new Option('--attach-cdp <port>', 'Local Chrome remote debugging port')
    .argParser(parsePortString)
    .env('FACTORY_CDP_PORT')
    .default('9222');
}

function registerPortalCommands(
  parent: Command,
  names: { prefill: string; recorder: string },
  hidden: boolean,
) {
  const opts = hidden ? { hidden: true } : undefined;
  const place = (cmd: Command) => (hidden ? cmd.helpGroup('Application delivery:') : cmd);

  place(parent.command(`record <portal>`, opts))
    .description(
      'Record a live browser form fill via Chrome CDP into ~/.factory/recordings/<portal>.recorded.json',
    )
    .requiredOption(
      '--app <appId>',
      'Reference app ID used to auto-parameterize recorded values, e.g. APP-012',
    )
    .addOption(cdpPortOption())
    .option('--target-id <id>', 'Explicit Chrome CDP target ID to record')
    .option('--url-prefix <url>', 'Expected HTTPS origin/path prefix of target portal tab')
    .option('--include-static', 'Preserve non-sensitive unmatched static field values', false)
    .option('-o, --out <file>', 'Output path for generated recipe JSON')
    .option('--dry-run', 'Print a sample recipe to stdout, or write it to --out', false)
    .action(async (portal: string, commandOpts) => {
      await runRecordPortalCommand(portal, commandOpts);
    });

  place(parent.command('inspect-form', opts))
    .description(
      'Extract visible non-sensitive form controls (labels, names, selectors, options) from a Chrome CDP tab',
    )
    .addOption(cdpPortOption())
    .option('--target-id <id>', 'Explicit Chrome CDP target ID')
    .option('--url-prefix <url>', 'Expected HTTPS origin/path prefix of target tab')
    .option('-o, --out <file>', 'Optional output file for extracted form schema JSON')
    .action(async (commandOpts) => {
      await runInspectFormCommand(commandOpts);
    });

  place(parent.command('from-har <harFile>', opts))
    .description(
      'Export sanitized POST/PUT/PATCH payloads from a HAR capture as a *.har-payload.json report (incompatible with --recipe-file)',
    )
    .requiredOption(
      '--app <appId>',
      'Reference app ID used to parameterize payload values, e.g. APP-012',
    )
    .option(
      '-o, --out <file>',
      'Output path for the HAR payload report (default: <app>.har-payload.json)',
    )
    .action(async (harFile: string, commandOpts) => {
      await runFromHarCommand(harFile, commandOpts);
    });

  place(parent.command(`${names.prefill} <appId>`, opts))
    .description(
      'Generate a ServiceNow Catalog Item deep-link with sysparm_variable_values prefilled (Zero-CDP T1)',
    )
    .option('--base-url <url>', 'ServiceNow instance HTTPS URL')
    .option('--sys-id <id>', 'ServiceNow Catalog Item 32-char hex sys_id')
    .action((appId: string, commandOpts) => {
      runPrefillUrlCommand(appId, commandOpts);
    });

  place(parent.command('bookmarklet <appId>', opts))
    .description('Generate a Zero-CDP autofill bookmarklet for locked-down Win11 browsers (T2)')
    .addOption(
      new Option('-p, --portal <portal>', 'Portal recipe')
        .choices(['sailpoint', 'cyberark', 'servicenow'])
        .default('sailpoint'),
    )
    .option('--sys-id <id>', 'ServiceNow catalog item sys_id (or SERVICENOW_CAT_ITEM_SYS_ID)')
    .option('--recipe-file <file>', 'Standalone recorded portal recipe JSON file')
    .option('--html <file>', 'Optional output HTML file with a properly escaped bookmark link')
    .action((appId: string, commandOpts) => {
      runBookmarkletCommand(appId, commandOpts);
    });

  place(parent.command(names.recorder, opts))
    .description(
      'Generate a Zero-CDP in-browser recorder bookmarklet that auto-parameterizes sanitized inputs (T2)',
    )
    .requiredOption('--app <appId>', 'Reference app ID for auto-parameterization, e.g. APP-012')
    .action((commandOpts) => {
      runBookmarkletRecorderCommand(commandOpts);
    });
}

const program = new Command();
registerHarnessCommands(program);

program
  .name('factory')
  .description(
    'Migration Factory CLI — Onboarding Autofill, Batch PRs, CodeGraph, Verify & MCP Server',
  )
  .version('0.4.0');

program
  .command('onboard <appId>')
  .helpGroup('Application delivery:')
  .description(
    'Run cross-system onboarding (GHE API, Harness API, and local Chrome CDP Portal Autofill)',
  )
  .addOption(
    new Option('-c, --channel <channel>', 'Channel to execute')
      .choices(['all', 'ghe', 'harness', 'portal'])
      .default('all'),
  )
  .addOption(
    new Option('-p, --portal <portal>', 'Portal recipe')
      .choices(['sailpoint', 'cyberark', 'servicenow'])
      .default('sailpoint'),
  )
  .option('--sys-id <id>', 'ServiceNow catalog item sys_id (or SERVICENOW_CAT_ITEM_SYS_ID)')
  .option('--recipe-file <file>', 'Standalone recorded portal recipe JSON file for autofill')
  .option('--target-id <id>', 'Explicit Chrome CDP page target ID when multiple tabs match')
  .addOption(cdpPortOption())
  .option('--harness-account <id>', 'Harness accountIdentifier (overrides HARNESS_ACCOUNT_ID)')
  .option('--harness-org <id>', 'Harness orgIdentifier (overrides HARNESS_ORG_ID)')
  .option('--harness-project <id>', 'Harness projectIdentifier (overrides HARNESS_PROJECT_ID)')
  .option(
    '--dry-run',
    'Preview derived parameters and receipts without calling external systems',
    false,
  )
  .option('--retry-sync-json <json>', 'Retry syncing an already-completed onboarding receipt JSON')
  .option(
    '--server <url>',
    'factory-server URL for receipt sync',
    parseHttpServerUrl,
    DEFAULT_SERVER,
  )
  .action(async (appId: string, opts) => {
    await runOnboardCommand(appId, opts);
  });

const portal = program
  .command('portal')
  .description(
    'Record and prefill locked-down portal forms. The bookmarklet fills the form and does not submit it.',
  )
  .helpGroup('Application delivery:');
portal.addHelpText(
  'after',
  `
Examples:
  $ factory portal bookmarklet APP-014 --portal sailpoint
  $ factory portal prefill APP-014
  $ factory portal record sailpoint --app APP-012 --dry-run
`,
);
registerPortalCommands(portal, { prefill: 'prefill', recorder: 'recorder' }, false);
registerPortalCommands(program, { prefill: 'prefill-url', recorder: 'bookmarklet-recorder' }, true);

program
  .command('batch-pr')
  .helpGroup('Code migration:')
  .description(
    'Generate deterministic mechanical PRs across multiple repositories from @factory/agent-kit',
  )
  .addOption(
    new Option('-r, --recipe <id>', 'Recipe ID')
      .choices(manifest.batchRecipes.map((recipe) => recipe.id))
      .makeOptionMandatory(true),
  )
  .requiredOption('--repos <list>', 'Comma-separated app IDs, e.g. APP-012,APP-014,APP-022')
  .option(
    '--apply',
    'Apply changes (writes locally when --local-dir is set, or opens verified GHE PRs when GHE_BASE_URL + GHE_TOKEN are set)',
    false,
  )
  .option('--local-dir <dir>', 'Local directory to apply templates/replacements strictly offline')
  .option('--retry-sync-json <json>', 'Retry syncing an already-completed batch-pr run JSON')
  .option(
    '--server <url>',
    'factory-server URL for run tracking',
    parseHttpServerUrl,
    DEFAULT_SERVER,
  )
  .action(async (opts) => {
    await runBatchPrCommand(opts);
  });

program
  .command('verify [dir]')
  .helpGroup('Code migration:')
  .description('Run deterministic @factory/agent-kit Work Package checks (WP-00 ~ WP-04)')
  .option('--wp <wp>', 'Filter rules by Work Package, e.g. WP-00 or WP-01')
  .option('--app <appId>', 'Bind or verify application ownership (required for --init-baseline)')
  .option(
    '--init-baseline',
    'Create a SHA-256 .factory/wp00-baseline.json snapshot manifest bound to --app <appId>',
    false,
  )
  .option(
    '--golden-master-report <file>',
    'Optional verified Golden Master equivalence JSON report to attach during --init-baseline',
  )
  .option(
    '--check-guardrails',
    'Run Stage 1 deterministic guardrails (frozen WP-00 baseline, excuse comments, commit trailers, diff threshold)',
    false,
  )
  .option(
    '--write-evidence',
    'Write SHA-256 signed .factory/evidence-manifest.json (implies --check-guardrails)',
    false,
  )
  .action(async (dir: string | undefined, opts) => {
    await runVerifyCommand(dir ?? '.', opts);
  });

const kitCmd = program
  .command('kit')
  .helpGroup('Code migration:')
  .description('Manage and project @factory/agent-kit into target repositories');

kitCmd
  .command('sync [dir]')
  .description(
    'Project factory-mode router and Copilot prompt files (.github/copilot-instructions.md, .github/prompts/)',
  )
  .option('--all', 'Project all 21 playbooks instead of the 9 core migration playbooks', false)
  .option('--dry-run', 'Preview planned file updates without writing to disk', false)
  .option(
    '--check',
    'Verify projected files match @factory/agent-kit without modifying (exits 1 on drift)',
    false,
  )
  .option('--force', 'Overwrite unmanaged or locally edited target files', false)
  .action(async (dir: string | undefined, opts) => {
    await runKitSyncCommand(dir ?? '.', opts);
  });

kitCmd
  .command('playbook [id]')
  .description(
    'List or fetch a @factory/agent-kit playbook via REST API (falls back to local package)',
  )
  .option('--server <url>', 'factory-server REST API URL', parseHttpServerUrl, DEFAULT_SERVER)
  .option('--offline', 'Read directly from local @factory/agent-kit package without HTTP', false)
  .option('--json', 'Output JSON instead of Markdown', false)
  .action(async (id: string | undefined, opts) => {
    await runKitPlaybookCommand(id, opts);
  });

kitCmd
  .command('principle [ids...]')
  .description(
    'List or fetch @factory/agent-kit principles via REST API (falls back to local package)',
  )
  .option('--server <url>', 'factory-server REST API URL', parseHttpServerUrl, DEFAULT_SERVER)
  .option('--offline', 'Read directly from local @factory/agent-kit package without HTTP', false)
  .option('--json', 'Output JSON instead of Markdown', false)
  .action(async (ids: string[], opts) => {
    await runKitPrincipleCommand(ids, opts);
  });

program
  .command('scan [dir]')
  .helpGroup('Code migration:')
  .description('Scan NetCOBOL, ASE DDL and schedules into a versioned fact bundle')
  .option('--app-id <id>', 'Owning application identifier')
  .option(
    '--copy-path <dir>',
    'COPY search directory in priority order (repeatable)',
    (dir: string, dirs: string[]) => [...dirs, dir],
    [],
  )
  .option('--ddl-dir <dir>', 'Directory containing exported ASE DDL')
  .option('--schedule-dir <dir>', 'Directory containing JCL, JIL, cron and wrapper scripts')
  .option('--listing <file>', 'Include the compiler listing in build coverage')
  .option('--out <dir>', 'Fact bundle directory', '.factory/bundle')
  .option('--push', 'Publish from a shared directory under the server FACTORY_ARTIFACT_ROOT')
  .option('--server <url>', 'factory-server URL', parseHttpServerUrl, DEFAULT_SERVER)
  .action(async (dir: string | undefined, opts) => runScanCommand(dir ?? '.', opts));

async function exportGraph(bundleDir?: string) {
  await runGraphExportCommand(bundleDir ?? '.factory/bundle');
}

const graphCmd = program
  .command('graph <nodeId>')
  .helpGroup('Code migration:')
  .description(
    'Query CodeGraph blast radius, Sybase shared locks, and OpenWiki claims from factory-server',
  )
  .option('--server <url>', 'factory-server URL', parseHttpServerUrl, DEFAULT_SERVER)
  .option('--local <bundleDir>', 'Query an offline single-repository bundle')
  .option('--json', 'Print the complete impact response as JSON')
  .action(async (nodeId: string, opts) => {
    await runGraphCommand(nodeId, opts);
  });

graphCmd
  .command('export [bundleDir]')
  .description(
    'Export resolved dependencies from a scan bundle as Graphify node-link JSON on stdout',
  )
  .action(exportGraph);

program
  .command('graph-export [bundleDir]', { hidden: true })
  .helpGroup('Code migration:')
  .description(
    'Export resolved dependencies from a scan bundle as Graphify node-link JSON on stdout',
  )
  .action(exportGraph);

program
  .command('status [dir]')
  .helpGroup('Application delivery:')
  .description(
    'Inspect the local scan bundle, Agent Kit lock, and WP-00 baseline; list next commands to run from the repository root (auto-detected in Git)',
  )
  .option('--json', 'Print repository state, problems and nextActions with argument arrays as JSON')
  .option(
    '--server <url>',
    'Also check Factory server health and MCP discovery',
    parseHttpServerUrl,
  )
  .action(runStatusCommand);

program
  .command('mcp-config')
  .helpGroup('Local services:')
  .description(
    'Print ready-to-paste MCP client configuration for VS Code (.vscode/mcp.json), Cursor (.cursor/mcp.json), or Copilot (.mcp.json)',
  )
  .addOption(
    new Option('--client <client>', 'Target MCP client configuration schema')
      .choices(['vscode', 'cursor', 'copilot'])
      .default('vscode'),
  )
  .addOption(
    new Option('--auth-mode <mode>', 'VS Code auth variable syntax when --with-auth is enabled')
      .choices(['input', 'env'])
      .default('input'),
  )
  .option('--server <url>', 'factory-server URL', parseHttpServerUrl, DEFAULT_SERVER)
  .option(
    '--with-auth',
    'Include Authorization Bearer header using client-native variable syntax',
    false,
  )
  .action(
    (opts: {
      client: 'vscode' | 'cursor' | 'copilot';
      authMode: 'input' | 'env';
      server: string;
      withAuth: boolean;
    }) => {
      const endpoint = `${parseHttpServerUrl(opts.server)}/mcp`;
      const tokenName = process.env.FACTORY_API_TOKEN?.trim()
        ? 'FACTORY_API_TOKEN'
        : process.env.FACTORY_WRITE_TOKEN?.trim()
          ? 'FACTORY_WRITE_TOKEN'
          : undefined;
      const includeAuth = opts.withAuth || tokenName !== undefined;
      const tokenVariable = tokenName ?? 'FACTORY_API_TOKEN';

      if (opts.client === 'vscode') {
        const serverEntry: Record<string, unknown> = {
          type: 'http',
          url: endpoint,
        };
        const output: Record<string, unknown> = {};
        if (includeAuth) {
          if (opts.authMode === 'env') {
            serverEntry.headers = {
              Authorization: 'Bearer ${env:' + tokenVariable + '}',
            };
          } else {
            output.inputs = [
              {
                type: 'promptString',
                id: 'factory-api-token',
                description: 'Factory Server Bearer API Token',
                password: true,
              },
            ];
            serverEntry.headers = {
              Authorization: 'Bearer ${input:factory-api-token}',
            };
          }
        }
        output.servers = { factory: serverEntry };
        console.error('# Target file: .vscode/mcp.json (VS Code)');
        console.log(JSON.stringify(output, null, 2));
        return;
      }

      if (opts.client === 'cursor') {
        const serverEntry: Record<string, unknown> = {
          type: 'http',
          url: endpoint,
        };
        if (includeAuth) {
          serverEntry.headers = {
            Authorization: 'Bearer ${env:' + tokenVariable + '}',
          };
        }
        console.error('# Target file: .cursor/mcp.json (Cursor)');
        console.log(
          JSON.stringify(
            {
              mcpServers: {
                factory: serverEntry,
              },
            },
            null,
            2,
          ),
        );
        return;
      }

      // Copilot portable MCP schema (.mcp.json / ~/.copilot/mcp-config.json)
      const serverEntry: Record<string, unknown> = {
        type: 'http',
        url: endpoint,
      };
      if (includeAuth) {
        serverEntry.headers = {
          Authorization: 'Bearer ${' + tokenVariable + '}',
        };
      }
      console.error('# Target file: .mcp.json or ~/.copilot/mcp-config.json (Copilot portable)');
      console.log(
        JSON.stringify(
          {
            mcpServers: {
              factory: serverEntry,
            },
          },
          null,
          2,
        ),
      );
    },
  );

function attachChildLifecycle(child: ReturnType<typeof spawn>, label: string): void {
  child.on('error', (err) => {
    console.error(`[factory] Failed to start ${label}: ${err.message}`);
    process.exit(1);
  });
  child.on('exit', (code, signal) => {
    if (signal) {
      const sigNum = osConstants.signals[signal] ?? 1;
      process.exit(128 + sigNum);
    }
    process.exit(code ?? 1);
  });
}

program
  .command('server')
  .helpGroup('Local services:')
  .description(
    `Start the shared factory-server (loopback-bound Hono REST API + ${MCP_TOOL_COUNT} read-only MCP tools)`,
  )
  .addOption(
    new Option('-p, --port <port>', 'Port to listen on')
      .argParser(parsePortString)
      .env('FACTORY_SERVER_PORT')
      .default('4310'),
  )
  .option(
    '--host <hostname>',
    'Hostname to bind (non-loopback requires FACTORY_API_TOKEN or FACTORY_WRITE_TOKEN)',
    process.env.FACTORY_SERVER_HOST ?? '127.0.0.1',
  )
  .action((opts: { port: string; host: string }) => {
    const serverEntry = resolve(REPO_ROOT, 'packages/server/src/index.ts');
    const child = spawn(process.execPath, [serverEntry], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        FACTORY_SERVER_PORT: opts.port,
        FACTORY_SERVER_HOST: opts.host,
      },
    });
    attachChildLifecycle(child, 'factory-server');
  });

program
  .command('ui')
  .helpGroup('Local services:')
  .description('Launch the factory Linear / Raycast web workspace (Vite dev server)')
  .option('-p, --port <port>', 'Port to listen on', parsePortString, '5173')
  .action((opts: { port: string }) => {
    const child = spawn('pnpm', ['exec', 'vite', '--port', opts.port], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    attachChildLifecycle(child, 'Vite UI');
  });

program.addHelpText(
  'after',
  `
Examples:
  $ factory onboard APP-014
  $ factory harness run APP-014 --flow full-onboard --dry-run
  $ factory harness run APP-014 --pipeline dev-ci --watch
  $ factory harness execution evidence <executionId> --project app_014_custody_recon
  $ factory portal bookmarklet APP-014 --portal sailpoint
  $ factory verify . --app APP-014 --write-evidence
`,
);

try {
  await program.parseAsync(process.argv);
} catch (err) {
  console.error(`\n[error] ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
}
