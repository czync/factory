import {
  SERVICE_NOW_PATH,
  SERVICE_NOW_QUERY,
  serviceNowTarget,
} from '../../packages/shared/serviceNow.ts';
import { deriveAppParams, type DerivedAppParams } from '../../packages/shared/onboardingParams.ts';
import { buildRecordedBookmarklet } from '../../packages/shared/recordedBookmarklet.ts';
import {
  autofillBookmarkletHref,
  autofillConsoleScript,
} from '../../packages/shared/zeroCdpFormRuntime.ts';
import type { OnboardingApp } from '@/data/executionData';

export type PortalKey = 'sailpoint' | 'cyberark' | 'servicenow';

export type BookmarkletParamKey = keyof DerivedAppParams;
export type BookmarkletParams = DerivedAppParams;

export interface PortalSelectorSpec {
  shortName: string;
  label: string;
  origin: string;
  pathPrefix: string;
  query: ReadonlyArray<readonly [string, string]>;
  fields: ReadonlyArray<{
    selector: string;
    key: BookmarkletParamKey;
  }>;
}

export const PORTAL_SELECTORS: Record<PortalKey, PortalSelectorSpec> = {
  sailpoint: {
    shortName: 'SailPoint',
    label: 'SailPoint AWS Role Group',
    origin: 'https://sailpoint.corp.internal',
    pathPrefix: '/identityiq/request',
    query: [],
    fields: [
      { selector: "input[name='application_id']", key: 'appId' },
      { selector: "input[name='entitlement_name']", key: 'iamRole' },
      { selector: "input[name='cost_center']", key: 'costCenter' },
      { selector: "input[name='aws_namespace']", key: 'namespace' },
    ],
  },
  cyberark: {
    shortName: 'CyberArk',
    label: 'CyberArk Safe & Vault Mount',
    origin: 'https://cyberark.corp.internal',
    pathPrefix: '/PasswordVault/v10/safes/new',
    query: [],
    fields: [
      { selector: "input[name='safeName']", key: 'vaultSafe' },
      { selector: "input[name='ownerGroup']", key: 'iamRole' },
      { selector: "input[name='costCenter']", key: 'costCenter' },
    ],
  },
  servicenow: {
    shortName: 'ServiceNow',
    label: 'ServiceNow Standard Change',
    origin: 'https://servicenow.corp.internal',
    pathPrefix: SERVICE_NOW_PATH,
    query: SERVICE_NOW_QUERY,
    fields: [
      { selector: "input[name='short_description']", key: 'changeSummary' },
      { selector: "input[name='cmdb_ci']", key: 'appId' },
      { selector: "input[name='cost_center']", key: 'costCenter' },
    ],
  },
};

function targetSpec(portal: PortalKey, sysId?: string): PortalSelectorSpec {
  const spec = PORTAL_SELECTORS[portal];
  if (portal !== 'servicenow') return spec;
  const url = serviceNowTarget(spec.origin, sysId);
  return { ...spec, pathPrefix: url.pathname, query: [...url.searchParams] };
}

export function deriveBookmarkletParams(app: OnboardingApp): BookmarkletParams {
  return deriveAppParams(app.id);
}

export function buildAutofillBookmarkletHref(
  app: OnboardingApp,
  portal: PortalKey,
  sysId?: string,
): string {
  const params = deriveBookmarkletParams(app);
  const spec = targetSpec(portal, sysId);
  const entries = spec.fields.map((field) => ({
    s: field.selector,
    n: field.selector,
    v: params[field.key],
    r: true,
  }));

  return autofillBookmarkletHref({
    appId: params.appId,
    origin: spec.origin,
    pathPrefix: spec.pathPrefix,
    query: spec.query,
    entries,
  });
}

export function buildAutofillConsoleScript(
  app: OnboardingApp,
  portal: PortalKey,
  sysId?: string,
): string {
  const params = deriveBookmarkletParams(app);
  const spec = targetSpec(portal, sysId);
  const entries = spec.fields.map((field) => ({
    s: field.selector,
    n: field.selector,
    v: params[field.key],
    r: true,
  }));

  return autofillConsoleScript({
    appId: params.appId,
    origin: spec.origin,
    pathPrefix: spec.pathPrefix,
    query: spec.query,
    entries,
  });
}

export function buildRecorderBookmarkletHref(
  app: OnboardingApp,
  portal: PortalKey,
  sysId?: string,
): string {
  const params = deriveBookmarkletParams(app);
  const spec = targetSpec(portal, sysId);
  return buildRecordedBookmarklet({
    appId: params.appId,
    portal,
    label: `${spec.shortName} Recorded Recipe`,
    origin: spec.origin,
    pathPrefix: spec.pathPrefix,
    query: spec.query,
    paramMap: {
      changeSummary: params.changeSummary,
      iamRole: params.iamRole,
      namespace: params.namespace,
      vaultSafe: params.vaultSafe,
      harnessService: params.harnessService,
      appSlug: params.appSlug,
      appIdentifier: params.appIdentifier,
      costCenter: params.costCenter,
      appId: params.appId,
      appIdLower: params.appIdLower,
    },
  });
}
