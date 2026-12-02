import { validateServiceNowSysId } from '../../../shared/serviceNow.ts';
import { runPortalAutofill } from '../lib/cdp.ts';
import {
  deriveAppParams,
  generateClientOperationId,
  shellQuoteSingle,
  syncToFactoryServer,
} from '../lib/derive.ts';

const HARNESS_SCOPE_ID_REGEX = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/;

export interface OnboardOptions {
  channel: 'all' | 'ghe' | 'harness' | 'portal';
  portal: string;
  attachCdp: string;
  dryRun: boolean;
  server: string;
  recipeFile?: string;
  sysId?: string;
  targetId?: string;
  retrySyncJson?: string;
  harnessAccount?: string;
  harnessOrg?: string;
  harnessProject?: string;
}

interface StepOutcome {
  ok: boolean;
  mode: 'live' | 'dry-run';
  step: string;
  receipt: string;
  note: string;
}

async function runGheStep(slug: string, dryRun: boolean): Promise<StepOutcome> {
  if (dryRun) {
    return {
      ok: true,
      mode: 'dry-run',
      step: 'GHE Repository Check (Dry-Run)',
      receipt: `dry-run:ghe:custody/${slug}`,
      note: 'Dry-run preview; set GHE_BASE_URL & GHE_TOKEN and omit --dry-run to verify repository.',
    };
  }

  const baseUrl = process.env.GHE_BASE_URL?.trim();
  const token = process.env.GHE_TOKEN?.trim();
  if (!baseUrl || !token) {
    return {
      ok: false,
      mode: 'dry-run',
      step: 'GHE Repository Verification',
      receipt: 'missing-ghe-credentials',
      note: 'GHE_BASE_URL and GHE_TOKEN are required for live GHE onboarding (or pass --dry-run).',
    };
  }

  const expectedFullName = `custody/${slug}`;
  const endpoint = `${baseUrl.replace(/\/$/, '')}/api/v3/repos/custody/${encodeURIComponent(slug)}`;
  try {
    const res = await fetch(endpoint, {
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(4000),
    });

    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'GHE Repository Verification',
        receipt: `ghe-redirect-${res.status}`,
        note: `GHE API returned unexpected redirect HTTP ${res.status} for ${endpoint}; refusing to record live receipt.`,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'GHE Repository Verification',
        receipt: `ghe-http-${res.status}`,
        note: `GHE API returned HTTP ${res.status} for ${endpoint}; refusing to record live receipt.`,
      };
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('json')) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'GHE Repository Verification',
        receipt: 'ghe-non-json-response',
        note: `GHE API returned unexpected Content-Type "${contentType || 'missing'}" for ${endpoint}; refusing to record live receipt.`,
      };
    }

    const data = (await res.json()) as { id?: unknown; full_name?: unknown };
    if (
      typeof data.id !== 'number' ||
      typeof data.full_name !== 'string' ||
      data.full_name.toLowerCase() !== expectedFullName.toLowerCase()
    ) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'GHE Repository Verification',
        receipt: 'ghe-invalid-response',
        note: `GHE API response did not match expected repository ${expectedFullName} for ${endpoint}.`,
      };
    }

    return {
      ok: true,
      mode: 'live',
      step: 'GHE Repository Verified (Read-Only)',
      receipt: `ghe-repo:${data.id}:${data.full_name}`,
      note: `Verified GHE repository ${data.full_name} (id=${data.id}) via ${baseUrl}.`,
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'dry-run',
      step: 'GHE Repository Verification',
      receipt: 'ghe-network-error',
      note: `Failed to reach GHE API: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function runHarnessStep(
  harnessService: string,
  dryRun: boolean,
  scopeOpts: { account?: string; org?: string; project?: string },
): Promise<StepOutcome> {
  const accountId = (scopeOpts.account ?? process.env.HARNESS_ACCOUNT_ID ?? '').trim();
  const orgId = (scopeOpts.org ?? process.env.HARNESS_ORG_ID ?? '').trim();
  const projectId = (scopeOpts.project ?? process.env.HARNESS_PROJECT_ID ?? '').trim();

  if (dryRun) {
    const scopePreview = [
      `account=${accountId || '<HARNESS_ACCOUNT_ID>'}`,
      orgId ? `org=${orgId}` : null,
      projectId ? `project=${projectId}` : null,
    ]
      .filter(Boolean)
      .join(', ');
    return {
      ok: true,
      mode: 'dry-run',
      step: 'Harness Service Check (Dry-Run)',
      receipt: `dry-run:harness:${harnessService}`,
      note: `Dry-run preview (${scopePreview}); set HARNESS_BASE_URL, HARNESS_API_KEY & HARNESS_ACCOUNT_ID and omit --dry-run for live verification.`,
    };
  }

  const baseUrl = process.env.HARNESS_BASE_URL?.trim();
  const apiKey = process.env.HARNESS_API_KEY?.trim();
  if (!baseUrl || !apiKey) {
    return {
      ok: false,
      mode: 'dry-run',
      step: 'Harness Service Verification',
      receipt: 'missing-harness-credentials',
      note: 'HARNESS_BASE_URL and HARNESS_API_KEY are required for live Harness onboarding (or pass --dry-run).',
    };
  }

  if (!accountId || !HARNESS_SCOPE_ID_REGEX.test(accountId)) {
    return {
      ok: false,
      mode: 'dry-run',
      step: 'Harness Service Verification',
      receipt: 'missing-harness-scope',
      note: 'HARNESS_ACCOUNT_ID (or --harness-account) is required by Harness /ng/api/servicesV2 (plus HARNESS_ORG_ID & HARNESS_PROJECT_ID for project-scoped services).',
    };
  }

  if (orgId && !HARNESS_SCOPE_ID_REGEX.test(orgId)) {
    return {
      ok: false,
      mode: 'dry-run',
      step: 'Harness Service Verification',
      receipt: 'invalid-harness-org',
      note: `Invalid Harness orgIdentifier "${orgId}".`,
    };
  }

  if (projectId && !HARNESS_SCOPE_ID_REGEX.test(projectId)) {
    return {
      ok: false,
      mode: 'dry-run',
      step: 'Harness Service Verification',
      receipt: 'invalid-harness-project',
      note: `Invalid Harness projectIdentifier "${projectId}".`,
    };
  }

  if (projectId && !orgId) {
    return {
      ok: false,
      mode: 'dry-run',
      step: 'Harness Service Verification',
      receipt: 'invalid-harness-scope',
      note: 'HARNESS_ORG_ID (or --harness-org) is required when HARNESS_PROJECT_ID is specified.',
    };
  }

  const query = new URLSearchParams({ accountIdentifier: accountId });
  if (orgId) query.set('orgIdentifier', orgId);
  if (projectId) query.set('projectIdentifier', projectId);

  const endpoint = `${baseUrl.replace(/\/$/, '')}/ng/api/servicesV2/${encodeURIComponent(harnessService)}?${query.toString()}`;
  try {
    const res = await fetch(endpoint, {
      redirect: 'manual',
      headers: {
        'x-api-key': apiKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(4000),
    });

    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'Harness Service Verification',
        receipt: `harness-redirect-${res.status}`,
        note: `Harness API returned unexpected redirect HTTP ${res.status}; refusing to record live receipt.`,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'Harness Service Verification',
        receipt: `harness-http-${res.status}`,
        note: `Harness API returned HTTP ${res.status} for ${harnessService}; refusing to record live receipt.`,
      };
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('json')) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'Harness Service Verification',
        receipt: 'harness-non-json-response',
        note: `Harness API returned unexpected Content-Type "${contentType || 'missing'}"; refusing to record live receipt.`,
      };
    }

    const body = (await res.json()) as {
      data?: {
        accountId?: unknown;
        service?: {
          identifier?: unknown;
          orgIdentifier?: unknown;
          projectIdentifier?: unknown;
        };
      };
    };
    const svc = body.data?.service;
    const identifier = svc?.identifier;
    if (typeof identifier !== 'string' || identifier !== harnessService) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'Harness Service Verification',
        receipt: 'harness-service-mismatch',
        note: `Harness API returned service.identifier="${String(identifier ?? '')}", expected "${harnessService}".`,
      };
    }

    if (
      typeof body.data?.accountId === 'string' &&
      body.data.accountId &&
      body.data.accountId !== accountId
    ) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'Harness Service Verification',
        receipt: 'harness-account-mismatch',
        note: `Harness API response accountId "${body.data.accountId}" did not match requested accountIdentifier "${accountId}".`,
      };
    }

    if (
      orgId &&
      typeof svc?.orgIdentifier === 'string' &&
      svc.orgIdentifier &&
      svc.orgIdentifier !== orgId
    ) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'Harness Service Verification',
        receipt: 'harness-org-mismatch',
        note: `Harness API response orgIdentifier "${svc.orgIdentifier}" did not match requested "${orgId}".`,
      };
    }

    if (
      projectId &&
      typeof svc?.projectIdentifier === 'string' &&
      svc.projectIdentifier &&
      svc.projectIdentifier !== projectId
    ) {
      return {
        ok: false,
        mode: 'dry-run',
        step: 'Harness Service Verification',
        receipt: 'harness-project-mismatch',
        note: `Harness API response projectIdentifier "${svc.projectIdentifier}" did not match requested "${projectId}".`,
      };
    }

    const scopeSuffix = [accountId, orgId || null, projectId || null].filter(Boolean).join('/');
    return {
      ok: true,
      mode: 'live',
      step: 'Harness Service Verified',
      receipt: `harness-svc:${scopeSuffix}:${identifier}`,
      note: `Verified Harness service ${identifier} (scope=${scopeSuffix}) via ${baseUrl}.`,
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'dry-run',
      step: 'Harness Service Verification',
      receipt: 'harness-network-error',
      note: `Failed to reach Harness API: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function syncReceiptWithReport(
  serverUrl: string,
  appId: string,
  payload: {
    appId: string;
    step: string;
    channel: 'GHE API' | 'Harness API' | 'Portal Autofill';
    receipt: string;
    mode: 'live' | 'dry-run';
    clientOperationId?: string;
  },
): Promise<boolean> {
  if (payload.mode === 'dry-run') {
    console.log(
      `  [dry-run] Preview only; receipt ${payload.receipt} was not persisted to ${serverUrl}.`,
    );
    return true;
  }

  const idempotentPayload = {
    ...payload,
    clientOperationId: payload.clientOperationId ?? generateClientOperationId(),
  };
  const syncRes = await syncToFactoryServer(
    serverUrl,
    '/api/onboarding/receipts',
    idempotentPayload,
  );
  if (!syncRes.ok && idempotentPayload.mode === 'live') {
    console.warn(
      `  [warn] Upstream ${idempotentPayload.channel} step succeeded, but syncing receipt to ${serverUrl} failed (${syncRes.error ?? 'unreachable'}).`,
    );
    console.warn(
      `  Retry sync without repeating upstream call:\n  factory onboard ${appId} --server ${shellQuoteSingle(serverUrl)} --retry-sync-json ${shellQuoteSingle(JSON.stringify(idempotentPayload))}`,
    );
    return false;
  }
  return syncRes.ok;
}

export async function runOnboardCommand(appIdArg: string, opts: OnboardOptions): Promise<void> {
  const params = deriveAppParams(appIdArg);
  if (opts.sysId !== undefined) validateServiceNowSysId(opts.sysId);

  if (opts.dryRun && opts.retrySyncJson) {
    console.error(
      '\n[error] --dry-run cannot be combined with --retry-sync-json; no receipt was synced.\n',
    );
    process.exitCode = 1;
    return;
  }

  if (opts.retrySyncJson) {
    let rawParsed: unknown;
    try {
      rawParsed = JSON.parse(opts.retrySyncJson) as unknown;
    } catch {
      console.error('\n[error] --retry-sync-json must contain valid JSON.\n');
      process.exitCode = 1;
      return;
    }
    if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
      console.error('\n[error] --retry-sync-json must be a JSON object.\n');
      process.exitCode = 1;
      return;
    }
    const payload = { ...(rawParsed as Record<string, unknown>) };
    if (typeof payload.appId !== 'string' || !payload.appId.trim()) {
      console.error('\n[error] --retry-sync-json requires a non-empty appId.\n');
      process.exitCode = 1;
      return;
    }
    if (payload.appId.trim().toUpperCase() !== params.appId) {
      console.error(
        `\n[error] --retry-sync-json appId "${payload.appId}" does not match CLI argument "${params.appId}".\n`,
      );
      process.exitCode = 1;
      return;
    }
    const validChannels = new Set(['GHE API', 'Harness API', 'Portal Autofill']);
    if (
      typeof payload.step !== 'string' ||
      !payload.step.trim() ||
      payload.step.length > 160 ||
      typeof payload.channel !== 'string' ||
      !validChannels.has(payload.channel) ||
      typeof payload.receipt !== 'string' ||
      !payload.receipt.trim() ||
      payload.receipt.length > 256 ||
      payload.mode !== 'live'
    ) {
      console.error(
        '\n[error] --retry-sync-json must contain step, a supported channel, receipt, and mode="live".\n',
      );
      process.exitCode = 1;
      return;
    }
    payload.appId = params.appId;
    if (typeof payload.clientOperationId !== 'string' || !payload.clientOperationId.trim()) {
      payload.clientOperationId = generateClientOperationId();
    } else if (payload.clientOperationId.length > 128) {
      console.error('\n[error] --retry-sync-json clientOperationId is too long.\n');
      process.exitCode = 1;
      return;
    }
    const syncRes = await syncToFactoryServer(opts.server, '/api/onboarding/receipts', payload);
    if (!syncRes.ok) {
      console.error(
        `\n[error] Onboarding receipt sync retry failed: ${syncRes.error ?? 'unknown'}\n`,
      );
      console.error(
        `  Retry again with the same operation ID:\n  factory onboard ${params.appId} --server ${shellQuoteSingle(opts.server)} --retry-sync-json ${shellQuoteSingle(JSON.stringify(payload))}\n`,
      );
      process.exitCode = 1;
      return;
    }
    console.log(`\n[ok] Synced onboarding receipt (${syncRes.id}) to factory-server.\n`);
    return;
  }

  const cdpPort = Number(opts.attachCdp || process.env.FACTORY_CDP_PORT || 9222);

  console.log(`\nfactory onboard · ${params.appId} (${params.appSlug})`);
  console.log(
    `  namespace=${params.namespace}  costCenter=${params.costCenter}  iamRole=${params.iamRole}`,
  );
  console.log('');

  const runChannel = (name: 'ghe' | 'harness' | 'portal') =>
    opts.channel === 'all' || opts.channel === name;

  let hasFailures = false;

  if (runChannel('ghe')) {
    const res = await runGheStep(params.appSlug, opts.dryRun);
    const statusTag = res.ok ? res.mode : 'FAILED';
    console.log(`[GHE API · ${statusTag}] ${res.step} → ${res.receipt}`);
    console.log(`  ${res.note}`);
    if (!res.ok) {
      hasFailures = true;
    } else {
      const synced = await syncReceiptWithReport(opts.server, params.appId, {
        appId: params.appId,
        step: res.step,
        channel: 'GHE API',
        receipt: res.receipt,
        mode: res.mode,
      });
      if (!synced && res.mode === 'live') hasFailures = true;
    }
  }

  if (runChannel('harness')) {
    const res = await runHarnessStep(params.harnessService, opts.dryRun, {
      account: opts.harnessAccount,
      org: opts.harnessOrg,
      project: opts.harnessProject,
    });
    const statusTag = res.ok ? res.mode : 'FAILED';
    console.log(`[Harness API · ${statusTag}] ${res.step} → ${res.receipt}`);
    console.log(`  ${res.note}`);
    if (!res.ok) {
      hasFailures = true;
    } else {
      const synced = await syncReceiptWithReport(opts.server, params.appId, {
        appId: params.appId,
        step: res.step,
        channel: 'Harness API',
        receipt: res.receipt,
        mode: res.mode,
      });
      if (!synced && res.mode === 'live') hasFailures = true;
    }
  }

  if (runChannel('portal')) {
    const res = await runPortalAutofill(opts.portal, params, {
      cdpPort,
      dryRun: opts.dryRun,
      recipeFile: opts.recipeFile,
      sysId: opts.sysId,
      targetId: opts.targetId,
    });
    const statusTag = res.ok ? res.mode : 'FAILED';
    console.log(
      `[Portal Autofill · ${statusTag}] ${res.label} (${res.fieldsPopulated} fields) → ${res.receipt}`,
    );
    console.log(`  ${res.note}`);
    if (!res.ok) {
      hasFailures = true;
    } else {
      const synced = await syncReceiptWithReport(opts.server, params.appId, {
        appId: params.appId,
        step: res.label,
        channel: 'Portal Autofill',
        receipt: res.receipt,
        mode: res.mode,
      });
      if (!synced && res.mode === 'live') hasFailures = true;
    }
  }

  if (hasFailures) {
    console.error('\nOnboarding finished with errors (no failed steps were recorded as live).\n');
    process.exitCode = 1;
    return;
  }

  console.log('\nDone.\n');
}
