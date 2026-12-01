export const APP_ID_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,31}$/i;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{1,63}$/;
const SCALAR_SAFE_PATTERN = /^[^\r\n\0'"`\\]+$/;

export interface DerivedAppParams {
  appId: string;
  appIdLower: string;
  appSlug: string;
  appIdentifier: string;
  namespace: string;
  costCenter: string;
  iamRole: string;
  vaultSafe: string;
  harnessService: string;
  changeSummary: string;
}

const KNOWN_APPS: Record<string, { slug: string; costCenter: string }> = {
  'APP-012': { slug: 'nav-valuation-batch', costCenter: 'CC-4412' },
  'APP-014': { slug: 'custody-recon-engine', costCenter: 'CC-4412' },
  'APP-019': { slug: 'fx-settlement-feed', costCenter: 'CC-4418' },
  'APP-022': { slug: 'reg-reporting-eod', costCenter: 'CC-4420' },
};

export function validateAppId(rawAppId: string): string {
  const trimmed = rawAppId.trim();
  if (!APP_ID_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid appId "${rawAppId}". Expected 2-32 alphanumeric, hyphen, or underscore characters (e.g. APP-012).`,
    );
  }
  return trimmed.toUpperCase();
}

export function deriveAppParams(rawAppId: string): DerivedAppParams {
  const appId = validateAppId(rawAppId);
  const appIdLower = appId.toLowerCase();
  const known = KNOWN_APPS[appId];
  const rawSlug = known?.slug ?? `custody-${appIdLower.replace(/[^a-z0-9-]/g, '-')}`;
  if (!SLUG_PATTERN.test(rawSlug)) {
    throw new Error(`Derived appSlug "${rawSlug}" violates slug format constraints.`);
  }
  const costCenter = known?.costCenter ?? 'CC-4400';
  const rawIdentifier = rawSlug.replace(/[^a-zA-Z0-9_]/g, '_');
  const appIdentifier = /^[a-zA-Z_]/.test(rawIdentifier) ? rawIdentifier : `app_${rawIdentifier}`;
  if (!IDENTIFIER_PATTERN.test(appIdentifier)) {
    throw new Error(`Derived appIdentifier "${appIdentifier}" violates identifier constraints.`);
  }

  const params: DerivedAppParams = {
    appId,
    appIdLower,
    appSlug: rawSlug,
    appIdentifier,
    namespace: `custody-${appIdLower.replace(/[^a-z0-9-]/g, '-')}-dev`,
    costCenter,
    iamRole: `custody-${appIdLower.replace(/[^a-z0-9-]/g, '-')}-ecs-role`,
    vaultSafe: `SAFE-CUS-${appId.replace(/^APP-/i, '')}`,
    harnessService: `svc_${appIdLower.replace(/[^a-z0-9_]/g, '_')}`,
    changeSummary: `[Migration Factory] Standard AWS onboarding for ${appId} (${rawSlug})`,
  };

  for (const [key, val] of Object.entries(params)) {
    if (!SCALAR_SAFE_PATTERN.test(val)) {
      throw new Error(
        `Derived parameter "${key}" contains disallowed control or quote characters.`,
      );
    }
  }

  return params;
}
