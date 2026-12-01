// Serialized into the CDP and bookmarklet scripts. Keep the matcher self-contained.
export function matchesPathnameBoundary(actualPathname: string, expectedPrefix: string): boolean {
  const actual = (actualPathname || '/').split('/');
  const expected = expectedPrefix.replace(/\/+$/, '').split('/');
  if (actual.length < expected.length) return false;
  return expected.every((segment, index) => {
    if (segment === '<REDACTED_SEGMENT>' || segment.toUpperCase() === '%3CREDACTED_SEGMENT%3E') {
      return Boolean(actual[index]);
    }
    return segment === actual[index];
  });
}

// The pattern is saved in the recipe, while the original path stays in the tab.
export function redactPortalPath(pathname: string, sensitiveValue: RegExp): string {
  const opaque =
    /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|\d+|eyJ[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{24,})$/i;
  return (
    pathname
      .split('/')
      .map((segment) => {
        if (!segment) return '';
        try {
          const decoded = decodeURIComponent(segment);
          if (opaque.test(decoded) || sensitiveValue.test(decoded)) return '<REDACTED_SEGMENT>';
        } catch {
          return '<REDACTED_SEGMENT>';
        }
        return segment;
      })
      .join('/') || '/'
  );
}
