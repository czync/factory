import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { ZERO_CDP_FORM_RUNTIME } from '../../shared/zeroCdpFormRuntime.ts';

test('autofill verifies selected options, editable text and rejected writes inside an open shadow root', () => {
  function control(type: string, value: string) {
    return {
      type,
      value,
      tagName: 'INPUT',
      checked: false,
      disabled: false,
      readOnly: false,
      isConnected: true,
      isContentEditable: false,
      textContent: '',
      matches: () => false,
      getAttribute: () => null,
      dispatchEvent: (_event: Event) => true,
      click() {
        this.checked = !this.checked;
      },
    };
  }
  const dev = control('radio', 'dev');
  const prod = control('radio', 'prod');
  dev.disabled = true;
  const checkbox = control('checkbox', 'keep-this-value');
  const editable = { ...control('', ''), isContentEditable: true, tagName: 'DIV' };
  const reverted = control('text', '');
  reverted.dispatchEvent = () => {
    reverted.value = '';
    return true;
  };
  const locked = { ...control('text', ''), readOnly: true };
  const selectors = new Map([
    ['.env', [dev, prod]],
    ['#flag', [checkbox]],
    ['#summary', [editable]],
    ['#reverted', [reverted]],
    ['#locked', [locked]],
  ]);
  const shadowRoot = { querySelectorAll: (selector: string) => selectors.get(selector) ?? [] };
  const document = {
    querySelectorAll: (selector: string) => (selector === '*' ? [{ shadowRoot }] : []),
  };
  const fill = runInNewContext(ZERO_CDP_FORM_RUNTIME, { document, Event });
  const entries = [
    ['.env', 'prod'],
    ['#flag', 'true'],
    ['#summary', 'Hello'],
    ['#reverted', 'reject'],
    ['#locked', 'blocked'],
    ['.env', 'missing'],
    ['#flag', 'unknown'],
  ].map(([s, v]) => ({ s, n: s, v, r: true }));
  const result = fill({ entries });
  assert.equal(result.filled, 3);
  assert.deepEqual(
    Array.from(result.fieldResults, (field: { status: string }) => field.status),
    [
      'verified',
      'verified',
      'verified',
      'readback_mismatch',
      'not_editable',
      'invalid_option',
      'invalid_option',
    ],
  );
  assert.equal(dev.checked, false);
  assert.equal(prod.checked, true);
  assert.equal(checkbox.checked, true);
  assert.equal(checkbox.value, 'keep-this-value');
  assert.equal(editable.textContent, 'Hello');
  assert.equal(locked.value, '');
});
