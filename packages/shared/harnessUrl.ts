export interface HarnessScope {
  accountId: string;
  orgId: string;
  projectId: string;
}

export interface HarnessRoute extends HarnessScope {
  origin: string;
  pipelineId?: string;
  executionId?: string;
}

// Self-contained for use inside the bookmarklet. Reject ambiguous path/query pairs.
export function parseHarnessUrl(href: string, expectedOrigin: string): HarnessRoute {
  const url = new URL(href);
  if (
    !/^https?:$/.test(url.protocol) ||
    url.origin !== expectedOrigin ||
    url.username ||
    url.password
  )
    throw new Error('Unexpected Harness origin');
  const [fragment = '', search = ''] = url.hash.slice(1).split('?');
  let path = url.pathname;
  if (fragment.startsWith('/')) {
    if (/^\/(?:ng\/?)?$/.test(path))
      path = fragment.startsWith('/account/') ? '/ng' + fragment : fragment;
    else if (
      path.startsWith('/ng/account/') &&
      /^\/(?:pipelines|executions)(?:\/|$)/.test(fragment)
    )
      path = path.replace(/\/$/, '') + fragment;
    else throw new Error('Unexpected Harness route');
  }
  const match =
    /^\/ng\/account\/([^/]+)\/module\/cd\/orgs\/([^/]+)\/projects\/([^/]+)(?:\/pipelines(?:\/([^/]+)(?:\/executions\/([^/]+)(?:\/pipeline)?)?)?)?\/?$/.exec(
      path,
    );
  if (!match && path !== '/mock-portals/harness') throw new Error('Unexpected Harness route');
  const query = new URLSearchParams(url.search);
  new URLSearchParams(search || (fragment.startsWith('/') ? '' : fragment)).forEach((v, k) =>
    query.append(k, v),
  );
  function id(index: number, ...names: string[]) {
    const values = names.flatMap((k) => query.getAll(k));
    if (match?.[index]) values.push(decodeURIComponent(match[index]));
    if (values.some((v) => !/^[\w-]{1,128}$/.test(v)) || new Set(values).size > 1)
      throw new Error('Invalid or conflicting Harness resource identifiers');
    return values[0];
  }
  const accountId = id(1, 'accountId', 'accountIdentifier');
  const orgId = id(2, 'orgId', 'orgIdentifier');
  const projectId = id(3, 'projectId', 'projectIdentifier');
  const pipelineId = id(4, 'pipelineId', 'pipelineIdentifier');
  const executionId = id(5, 'executionId', 'planExecutionId');
  if (!accountId || !orgId || !projectId || (executionId && !pipelineId))
    throw new Error('Open a full Harness resource URL');
  return { origin: url.origin, accountId, orgId, projectId, pipelineId, executionId };
}

export function projectToAppId(projectId: string): string | undefined {
  const digits = /^app[_-](\d+)(?:[_-][\w-]+)?$/i.exec(projectId)?.[1];
  return digits ? 'APP-' + digits : undefined;
}
