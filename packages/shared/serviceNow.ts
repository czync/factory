import type { DerivedAppParams } from './onboardingParams.ts';

export const SERVICE_NOW_PATH = '/sp';
export const SERVICE_NOW_QUERY = [['id', 'sc_cat_item']] as const;
export const SERVICE_NOW_SYS_ID = /^[a-f0-9]{32}$/i;

function validateServiceNowBaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ServiceNow base URL "${rawUrl}".`);
  }
  const isLoopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error(`ServiceNow base URL "${rawUrl}" must use https://.`);
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}`;
}

export function validateServiceNowSysId(sysId: string | undefined): string {
  const item = sysId?.trim() ?? '';
  if (!SERVICE_NOW_SYS_ID.test(item)) {
    throw new Error('A 32-character hexadecimal ServiceNow catalog item sys_id is required.');
  }
  return item.toLowerCase();
}

export function serviceNowTarget(baseUrl: string, sysId: string | undefined): URL {
  const item = validateServiceNowSysId(sysId);
  const url = new URL(validateServiceNowBaseUrl(baseUrl) + SERVICE_NOW_PATH);
  for (const [key, value] of SERVICE_NOW_QUERY) url.searchParams.set(key, value);
  url.searchParams.set('sys_id', item);
  return url;
}

export function serviceNowPrefill(
  baseUrl: string,
  sysId: string | undefined,
  params: DerivedAppParams,
) {
  const variables = {
    cmdb_ci: params.appId,
    short_description: params.changeSummary,
    cost_center: params.costCenter,
    aws_namespace: params.namespace,
    iam_role: params.iamRole,
    vault_safe: params.vaultSafe,
  };
  const url = serviceNowTarget(baseUrl, sysId);
  url.searchParams.set('sysparm_variable_values', JSON.stringify(variables));
  return { appId: params.appId, url: url.href, variables };
}
