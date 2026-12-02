import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { buildRecorderBookmarklet } from '../src/lib/zeroCdp.ts';
import { matchesPathnameBoundary } from '../src/lib/cdp.ts';
import { recordedControlSelector } from '../../shared/recordedControl.ts';

test('redacted path segments remain matchable at a pathname boundary', () => {
  assert.equal(matchesPathnameBoundary('/sp/0123456789/form', '/sp/<REDACTED_SEGMENT>'), true);
  assert.equal(matchesPathnameBoundary('/sp/0123456789', '/sp/%3CREDACTED_SEGMENT%3E'), true);
  assert.equal(matchesPathnameBoundary('/spurious/0123456789', '/sp/<REDACTED_SEGMENT>'), false);
  assert.equal(matchesPathnameBoundary('/sp', '/sp/<REDACTED_SEGMENT>'), false);
  assert.equal(matchesPathnameBoundary('/sp//form', '/sp/<REDACTED_SEGMENT>'), false);
});

test('recorded controls inside same-origin frames use the owning document for uniqueness', () => {
  const frameDocument = {
    querySelectorAll(selector: string) {
      return selector === 'input[name="role"]' ? [field] : [];
    },
  };
  const field = {
    tagName: 'INPUT',
    ownerDocument: frameDocument,
    isContentEditable: false,
    id: '',
    getAttribute(name: string) {
      return name === 'name' ? 'role' : null;
    },
  } as unknown as HTMLElement;
  const pageDocument = globalThis.document;
  Object.assign(globalThis, { document: { querySelectorAll: () => [] } });
  try {
    assert.equal(recordedControlSelector(field, /secret/i), 'input[name="role"]');
  } finally {
    Object.assign(globalThis, { document: pageDocument });
  }
});

test('recorder keeps the final checked radio in a same-name group', async () => {
  const bookmarklet = buildRecorderBookmarklet('APP-022').bookmarklet;
  const source = decodeURIComponent(bookmarklet.slice('javascript:'.length));
  const listeners = new Map<string, (event: unknown) => void>();
  const makeRadio = (value: string) => ({
    nodeType: 1,
    tagName: 'INPUT',
    type: 'radio',
    name: 'decision',
    value,
    checked: false,
    id: '',
    isContentEditable: false,
    getAttribute(name: string) {
      if (name === 'value') return value;
      if (name === 'name') return 'decision';
      if (name === 'autocomplete') return '';
      if (name === 'aria-label') return '';
      return null;
    },
  });
  const radioA = makeRadio('approve');
  const radioB = makeRadio('reject');
  const document = {
    addEventListener(type: string, listener: (event: unknown) => void) {
      listeners.set(type, listener);
    },
    removeEventListener(type: string) {
      listeners.delete(type);
    },
    createElement() {
      return { style: {}, remove() {}, textContent: '' };
    },
    querySelector() {
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === 'input[name="decision"][value="approve"]') return [radioA];
      if (selector === 'input[name="decision"][value="reject"]') return [radioB];
      if (selector === 'input[name="decision"]') return [radioA, radioB];
      return [];
    },
    body: { appendChild() {} },
  };
  let copied = '';
  const context = {
    document,
    window: {} as Record<string, unknown>,
    location: { origin: 'https://example.test', pathname: '/request', search: '' },
    navigator: {
      clipboard: {
        writeText: async (value: string) => {
          copied = value;
        },
      },
    },
    URLSearchParams,
    setTimeout,
    clearTimeout,
    CSS: { escape: (value: string) => value },
    alert() {},
    prompt() {},
  };
  vm.runInNewContext(source, context);
  radioA.checked = true;
  listeners.get('change')?.({ target: radioA, composedPath: () => [radioA] });
  radioA.checked = false;
  radioB.checked = true;
  listeners.get('change')?.({ target: radioB, composedPath: () => [radioB] });
  radioA.checked = true;
  radioB.checked = false;
  listeners.get('change')?.({ target: radioA, composedPath: () => [radioA] });
  (context.window.__fRecStop as () => void)();
  await Promise.resolve();
  const fields = JSON.parse(copied).fields as Array<{ selector: string; checked: boolean }>;
  assert.deepEqual(
    fields.map((field) => [field.selector, field.checked]),
    [
      ['input[name="decision"][value="approve"]', true],
      ['input[name="decision"][value="reject"]', false],
    ],
  );
});

test('bookmarklet recorder captures fields from a same-origin iframe document', async () => {
  const bookmarklet = buildRecorderBookmarklet('APP-022').bookmarklet;
  const source = decodeURIComponent(bookmarklet.slice('javascript:'.length));
  const listeners = new Map<string, (event: unknown) => void>();
  const field = {
    nodeType: 1,
    tagName: 'INPUT',
    type: 'text',
    name: 'role',
    value: '',
    id: '',
    isContentEditable: false,
    ownerDocument: undefined as unknown,
    getAttribute(name: string) {
      if (name === 'name') return 'role';
      if (name === 'autocomplete' || name === 'aria-label') return '';
      return null;
    },
  };
  const frameDocument = {
    querySelectorAll(selector: string) {
      return selector === 'input[name="role"]' ? [field] : [];
    },
    addEventListener(type: string, listener: (event: unknown) => void) {
      listeners.set(`frame:${type}`, listener);
    },
    removeEventListener() {},
  };
  field.ownerDocument = frameDocument;
  const frame = { tagName: 'IFRAME', contentDocument: frameDocument };
  const document = {
    addEventListener(type: string, listener: (event: unknown) => void) {
      listeners.set(`page:${type}`, listener);
    },
    removeEventListener() {},
    createElement() {
      return { style: {}, remove() {}, textContent: '' };
    },
    querySelector() {
      return null;
    },
    querySelectorAll(selector: string) {
      return selector === '*' ? [frame] : [];
    },
    body: { appendChild() {} },
  };
  let copied = '';
  const context = {
    document,
    window: {} as Record<string, unknown>,
    location: { origin: 'https://example.test', pathname: '/request', search: '' },
    navigator: {
      clipboard: {
        writeText: async (value: string) => {
          copied = value;
        },
      },
    },
    URLSearchParams,
    setTimeout,
    clearTimeout,
    CSS: { escape: (value: string) => value },
  };
  vm.runInNewContext(source, context);
  field.value = 'custody-role';
  listeners.get('frame:input')?.({ target: field, composedPath: () => [field] });
  (context.window.__fRecStop as () => void)();
  await Promise.resolve();
  const fields = JSON.parse(copied).fields as Array<{
    selector: string;
    source?: string;
    staticValue?: string;
  }>;
  assert.equal(fields.length, 1);
  assert.equal(fields[0]?.selector, 'input[name="role"]');
});
