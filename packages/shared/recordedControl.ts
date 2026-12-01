// Keep this function self-contained so it can run in a portal tab.
export function recordedControlSelector(el: HTMLElement, sensitive: RegExp): string | null {
  const tag = el.tagName.toLowerCase();
  const testId = el.getAttribute('data-testid');
  if (testId) return '[data-testid=' + JSON.stringify(testId) + ']';
  if (el.id) return '[id=' + JSON.stringify(el.id) + ']';

  const name = el.getAttribute('name');
  const base = name ? tag + '[name=' + JSON.stringify(name) + ']' : tag;
  if ('type' in el && (el.type === 'checkbox' || el.type === 'radio')) {
    const value = el.getAttribute('value');
    if (name && value !== null && /^[a-z0-9_-]{1,32}$/i.test(value) && !sensitive.test(value)) {
      return base + '[value=' + JSON.stringify(value) + ']';
    }
    // Unidentified options are ambiguous when replayed on another form.
    const root = el.getRootNode();
    if (
      (root instanceof Document || root instanceof ShadowRoot) &&
      root.querySelectorAll(base).length === 1
    ) {
      return base;
    }
    return null;
  }
  if (name) return base;
  return el.isContentEditable ? tag + '[contenteditable]' : tag;
}
