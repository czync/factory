// Keep this function self-contained so it can run in a portal tab.
export function recordedControlSelector(el: HTMLElement, sensitive: RegExp): string | null {
  const isQueryable = (
    value: unknown,
  ): value is { querySelectorAll(selector: string): NodeListOf<Element> } =>
    Boolean(value && typeof value === 'object' && 'querySelectorAll' in value);
  const findDeepMatches = (root: unknown, selector: string): Element[] => {
    if (!isQueryable(root)) return [];
    const matches = Array.from(root.querySelectorAll(selector));
    for (const host of Array.from(root.querySelectorAll('*'))) {
      if ('shadowRoot' in host && isQueryable(host.shadowRoot)) {
        matches.push(...findDeepMatches(host.shadowRoot, selector));
      }
    }
    return matches;
  };
  const unique = (selector: string): string | null => {
    try {
      // Controls inside same-origin iframes belong to the frame document.
      // Querying the top document would report them as ambiguous or absent.
      const ownerDocument = el.ownerDocument;
      const pageDocument = typeof document === 'undefined' ? undefined : document;
      const root = ownerDocument ?? pageDocument ?? el.getRootNode();
      const matches = findDeepMatches(root, selector);
      return matches.length === 1 && matches[0] === el ? selector : null;
    } catch {
      return null;
    }
  };

  const tag = el.tagName.toLowerCase();
  const testId = el.getAttribute('data-testid');
  if (testId) return unique('[data-testid=' + JSON.stringify(testId) + ']');
  if (el.id) return unique('[id=' + JSON.stringify(el.id) + ']');

  const name = el.getAttribute('name');
  const base = name ? tag + '[name=' + JSON.stringify(name) + ']' : tag;
  if ('type' in el && (el.type === 'checkbox' || el.type === 'radio')) {
    const value = el.getAttribute('value');
    if (name && value !== null && /^[a-z0-9_-]{1,32}$/i.test(value) && !sensitive.test(value)) {
      return unique(base + '[value=' + JSON.stringify(value) + ']');
    }
    // Unidentified options are ambiguous when replayed on another form.
    return unique(base);
  }
  if (name) return unique(base);
  return unique(el.isContentEditable ? tag + '[contenteditable]' : tag);
}
