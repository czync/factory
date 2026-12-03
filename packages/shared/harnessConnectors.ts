import { deriveAppParams } from './onboardingParams.ts';

export const connectorTypes = [
  'Github',
  'Aws',
  'Artifactory',
  'HashiCorpVault',
  'DockerRegistry',
] as const;
export type ConnectorType = (typeof connectorTypes)[number];
export interface HarnessConnectorInput {
  identifier: string;
  name: string;
  type: ConnectorType;
  spec: Record<string, unknown>;
  tags?: Record<string, string>;
  description?: string;
  orgIdentifier?: string;
  projectIdentifier?: string;
}
export interface ConnectorOptions {
  projectId?: string;
  orgId?: string;
  repoName?: string;
  gheBaseUrl?: string;
  awsAccountId?: string;
  artifactoryUrl?: string;
  vaultUrl?: string;
  delegateSelector?: string;
}

export function hasPlaintextSecret(value: unknown): boolean {
  const seen = new Set<object>();
  function unsafe(v: unknown): boolean {
    if (typeof v === 'string')
      return /gh[pousr]_|github_pat_|(?:AKIA|ASIA)[0-9A-Z]{16}|eyJ[\w-]*\.[\w-]+|-----BEGIN [^\r\n]*PRIVATE KEY-----|https?:\/\/[^/\s@]+:[^/\s@]*@/i.test(
        v,
      );
    if (v === null || typeof v === 'boolean') return false;
    if (typeof v === 'number') return !Number.isFinite(v);
    if (typeof v !== 'object') return true;
    if (
      !Array.isArray(v) &&
      Object.getPrototypeOf(v) !== null &&
      Object.getPrototypeOf(v) !== Object.prototype
    )
      return true;
    if (seen.has(v)) return true;
    seen.add(v);
    const result = Object.entries(v).some(
      ([key, item]) =>
        unsafe(key) ||
        /^(?:password|passwd|token|accessToken|apiToken|bearerToken|apiKey|privateKey|secret|secretId|accessKey|accessKeyId|secretKey|secretAccessKey|clientSecret)$/i.test(
          key.replace(/[_-]/g, ''),
        ) ||
        (/(?:password|token|key|secret|secretId)Ref$/i.test(key) &&
          (typeof item !== 'string' || !/^(?:(?:org|account)\.)?[A-Za-z_][\w-]*$/.test(item))) ||
        unsafe(item),
    );
    seen.delete(v);
    return result;
  }
  return unsafe(value);
}

export function deriveConnectorByType(
  appId: string,
  type: ConnectorType,
  opts: ConnectorOptions = {},
): HarnessConnectorInput {
  const app = deriveAppParams(appId);
  const delegateSelectors = [opts.delegateSelector ?? 'custody-aws-delegate'];
  const registry = opts.artifactoryUrl ?? 'https://artifactory.aws.corp.internal';
  const registryAuth = {
    type: 'UsernamePassword',
    spec: { username: 'svc-artifactory', passwordRef: 'org.artifactory_token' },
  };
  let spec: Record<string, unknown>;
  switch (type) {
    case 'Github':
      spec = {
        url:
          (opts.gheBaseUrl ?? 'https://ghe.corp.internal').replace(/\/$/, '') +
          '/' +
          (opts.repoName ??
            'custody-org/' +
              (opts.projectId?.replaceAll('_', '-') ?? app.appIdLower + '-' + app.appSlug)),
        connectionType: 'Repo',
        authentication: {
          type: 'Http',
          spec: {
            type: 'UsernameToken',
            spec: { username: 'svc-harness-ghe', tokenRef: 'org.ghe_app_token' },
          },
        },
        apiAccess: { type: 'Token', spec: { tokenRef: 'org.ghe_app_token' } },
        delegateSelectors,
      };
      break;
    case 'Aws':
      spec = {
        credential: {
          type: 'AssumeIAMRole',
          spec: {
            delegateSelectors,
            roleArn:
              'arn:aws:iam::' + (opts.awsAccountId ?? '849201928320') + ':role/' + app.iamRole,
          },
        },
      };
      break;
    case 'Artifactory':
      spec = {
        artifactoryServerUrl: opts.artifactoryUrl ?? registry + '/artifactory',
        auth: registryAuth,
        delegateSelectors,
      };
      break;
    case 'HashiCorpVault':
      spec = {
        vaultUrl: opts.vaultUrl ?? 'https://vault.aws.corp.internal:8200',
        basePath: 'secret/custody/' + app.appIdLower,
        secretEngineVersion: 2,
        auth: {
          type: 'AppRole',
          spec: {
            appRoleId: 'approle-' + app.appIdLower,
            secretIdRef:
              'org.vault_approle_secret_' +
              app.appIdLower.replace(/^app-/, '').replaceAll('-', '_'),
          },
        },
        delegateSelectors,
      };
      break;
    case 'DockerRegistry':
      spec = {
        dockerRegistryUrl: registry,
        providerType: 'Other',
        auth: registryAuth,
        delegateSelectors,
      };
      break;
  }
  if (hasPlaintextSecret(spec))
    throw new Error('PLAINTEXT_SECRET_REJECTED: use Harness secret references');
  return {
    identifier:
      'conn_' +
      (type === 'HashiCorpVault' ? 'vault' : type.toLowerCase()) +
      '_' +
      app.appIdLower.replaceAll('-', '_'),
    name: app.appId + ' ' + type,
    type,
    spec,
    tags: { appId: app.appId },
    orgIdentifier: opts.orgId,
    projectIdentifier: opts.projectId,
  };
}

export function deriveAppConnectors(appId: string, opts?: ConnectorOptions) {
  return (['Github', 'Aws', 'Artifactory', 'HashiCorpVault'] as const).map((type) =>
    deriveConnectorByType(appId, type, opts),
  );
}
