import React from 'react';

const INLINE_CODE_PATTERN = /`([^`]+)`/g;
const UPPER_IDENT_PATTERN = /\b([A-Z][A-Z0-9]{1,}(?:_[A-Z0-9]+)+(?:\.[A-Z0-9_]+)?)\b/g;

/**
 * Splits markdown backtick spans (`code`) into crisp inline <code> elements.
 */
export function renderInlineCode(text: string): React.ReactNode {
  if (!text.includes('`')) return text;

  const parts = text.split(INLINE_CODE_PATTERN);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <code
        key={idx}
        className="mono rounded-[4px] px-1 py-px text-[11px] font-medium"
        style={{
          background: 'var(--bg-active)',
          color: 'var(--text-primary)',
        }}
      >
        {part}
      </code>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

/**
 * Formats SME specification strings so UPPER_SNAKE_CASE SQL/COBOL identifiers
 * render as crisp inline monospace tokens without awkward mid-word splits
 * (e.g. CUSTODY_FEE_DAILY never wraps as CUSTODY_FEE_DAIL / Y).
 */
export function renderSpecWithIdentifiers(text: string): React.ReactNode {
  const parts = text.split(UPPER_IDENT_PATTERN);
  if (parts.length === 1) return renderInlineCode(text);

  return parts.map((part, idx) => {
    if (idx % 2 === 1) {
      const segments = part.split('.');
      return (
        <code
          key={idx}
          className="mono inline rounded-[4px] px-1 py-px text-[11.5px] [overflow-wrap:anywhere]"
          style={{
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-hairline)',
            color: 'var(--text-primary)',
          }}
        >
          {segments.map((seg, sIdx) => (
            <React.Fragment key={sIdx}>
              {sIdx > 0 && (
                <>
                  .<wbr />
                </>
              )}
              {seg}
            </React.Fragment>
          ))}
        </code>
      );
    }
    return <React.Fragment key={idx}>{renderInlineCode(part)}</React.Fragment>;
  });
}
