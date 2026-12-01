import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { INITIAL_ONBOARDING_APPS } from '../../../src/data/executionData.ts';
import {
  buildAutofillBookmarkletHref,
  deriveBookmarkletParams,
  PORTAL_SELECTORS,
} from '../../../src/lib/zeroCdpBookmarklets.ts';
import { copyClipboardStep } from '../../../src/lib/clipboardStep.ts';
import { deriveAppParams } from '../src/lib/derive.ts';
import { buildAutofillBookmarklet, buildServiceNowPrefillUrl } from '../src/lib/zeroCdp.ts';
import { runOnboardCommand, type OnboardOptions } from '../src/commands/onboard.ts';
import {
  loadPortalRecipe,
  matchesUrlConstraint,
  parseRecipeUrlConstraint,
} from '../src/lib/cdp.ts';

test('workbench and CLI derive identical portal values for known and new apps', () => {
  const apps = [...INITIAL_ONBOARDING_APPS, { ...INITIAL_ONBOARDING_APPS[0], id: '  custom_id  ' }];
  for (const app of apps) assert.deepEqual(deriveBookmarkletParams(app), deriveAppParams(app.id));
});

test('ServiceNow deep-link matches the CLI recipe and workbench target', () => {
  const sysId = 'ABCDEF0123456789'.repeat(2);
  const spec = PORTAL_SELECTORS.servicenow;
  const result = buildServiceNowPrefillUrl('APP-022', { sysId, baseUrl: spec.origin });
  const url = new URL(result.url);
  const constraint = parseRecipeUrlConstraint(
    loadPortalRecipe('servicenow', undefined, { sysId }).recipe.urlPattern,
  );
  assert.ok(matchesUrlConstraint(result.url, constraint));
  const wrongItem = new URL(result.url);
  wrongItem.searchParams.set('sys_id', '0'.repeat(32));
  assert.equal(matchesUrlConstraint(wrongItem.href, constraint), false);
  for (const href of [
    buildAutofillBookmarkletHref(INITIAL_ONBOARDING_APPS[0]!, 'servicenow', sysId),
    buildAutofillBookmarklet('APP-022', 'servicenow', { sysId }).bookmarklet,
  ]) {
    const messages: string[] = [];
    runInNewContext(decodeURIComponent(href.slice('javascript:'.length)), {
      location: wrongItem,
      URLSearchParams,
      document: {
        createElement: () => ({ style: {} }),
        body: { appendChild: (el: { textContent: string }) => messages.push(el.textContent) },
      },
      setTimeout: () => {},
    });
    assert.match(messages.join(' '), /refused/i);
  }
  assert.equal(url.pathname, spec.pathPrefix);
  for (const [k, v] of spec.query) assert.equal(url.searchParams.get(k), v);
  assert.equal(url.searchParams.get('sys_id'), sysId.toLowerCase());
  assert.deepEqual(JSON.parse(url.searchParams.get('sysparm_variable_values')!), result.variables);
  assert.equal(result.variables.cost_center, deriveAppParams('APP-022').costCenter);
});

test('clipboard step advances only after write confirmation and leaves failed fields pending', async () => {
  const fields = [
    { key: 'a', value: 'alpha' },
    { key: 'b', value: 'beta' },
  ];
  const copied = new Set<string>();
  let finish!: () => void;
  const write = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let advanced = false;
  const result = copyClipboardStep(
    {
      writeText(value) {
        assert.equal(value, 'alpha');
        return write;
      },
    },
    fields,
    copied,
    0,
  ).then((progress) => {
    advanced = true;
    return progress;
  });
  await Promise.resolve();
  assert.equal(advanced, false);
  finish();
  assert.deepEqual(await result, { copiedKeys: new Set(['a']), nextIndex: 1 });
  await assert.rejects(copyClipboardStep(undefined, fields, copied, 0));
  await assert.rejects(
    copyClipboardStep(
      {
        writeText: async () => {
          throw new Error('denied');
        },
      },
      fields,
      copied,
      0,
    ),
  );
  assert.equal(copied.size, 0);
});

test('UI portal field counts match the canonical recipes', () => {
  for (const app of INITIAL_ONBOARDING_APPS) {
    for (const step of app.steps) {
      if (step.channel !== 'Portal Autofill' || !step.portalName) {
        continue;
      }
      const recipe = loadPortalRecipe(step.portalName.toLowerCase()).recipe;
      assert.equal(
        step.fieldCount,
        recipe.fields.length,
        `${app.id}/${step.id} should display the canonical recipe field count`,
      );
    }
  }
});

test('all CLI dry-run channels avoid upstream and receipt-sync fetches', async () => {
  const originalFetch = globalThis.fetch;
  const previousExitCode = process.exitCode;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('dry-run must not call fetch');
  };

  const baseOptions: Omit<OnboardOptions, 'channel'> = {
    portal: 'sailpoint',
    attachCdp: '9222',
    dryRun: true,
    server: 'http://127.0.0.1:9',
  };
  try {
    for (const channel of ['ghe', 'harness', 'portal', 'all'] as const) {
      process.exitCode = undefined;
      await runOnboardCommand('APP-012', { ...baseOptions, channel });
      assert.equal(process.exitCode, undefined, `${channel} dry-run should succeed locally`);
    }
  } finally {
    globalThis.fetch = originalFetch;
    process.exitCode = previousExitCode;
  }
  assert.equal(fetchCalls, 0);
});

test('dry-run plus retry-sync-json rejects before any network call', async (t) => {
  const diagnostic = t.mock.method(console, 'error', () => {});
  const originalFetch = globalThis.fetch;
  const previousExitCode = process.exitCode;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('conflicting dry-run options must not call fetch');
  };

  try {
    process.exitCode = undefined;
    await runOnboardCommand('APP-012', {
      channel: 'ghe',
      portal: 'sailpoint',
      attachCdp: '9222',
      dryRun: true,
      server: 'http://127.0.0.1:9',
      retrySyncJson: JSON.stringify({
        appId: 'APP-012',
        step: 'GHE Repository Verified',
        channel: 'GHE API',
        receipt: 'live-receipt',
        mode: 'live',
      }),
    });
    assert.equal(process.exitCode, 1);
  } finally {
    globalThis.fetch = originalFetch;
    process.exitCode = previousExitCode;
  }
  assert.match(String(diagnostic.mock.calls[0]?.arguments[0]), /dry-run/i);
  assert.equal(fetchCalls, 0);
});
