import { readFileSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import type { Sink, Span } from './contract.ts';

type SqlObjectKind = 'procedure' | 'view' | 'trigger';

interface FileText {
  text: string;
  lineStarts: number[];
}

function readText(filePath: string): FileText {
  const text = readFileSync(filePath, 'utf8');
  const lineStarts = [0];
  for (let index = text.indexOf('\n'); index >= 0; index = text.indexOf('\n', index + 1)) {
    lineStarts.push(index + 1);
  }
  return { text, lineStarts };
}

function lineNumber(lineStarts: number[], offset: number): number {
  let low = 0;
  let high = lineStarts.length;
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    if ((lineStarts[middle] ?? 0) <= offset) low = middle;
    else high = middle;
  }
  return low + 1;
}

function spanFor(filePath: string, source: FileText, start: number, end: number): Span {
  const byteStart = Buffer.byteLength(source.text.slice(0, start), 'utf8');
  const byteEnd = Buffer.byteLength(source.text.slice(0, end), 'utf8');
  return {
    filePath,
    lineStart: lineNumber(source.lineStarts, start),
    lineEnd: lineNumber(source.lineStarts, Math.max(start, end - 1)),
    byteStart,
    byteEnd,
    copyChain: [],
    reasons: [],
  };
}

function objectName(raw: string): string {
  return raw
    .trim()
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/^['"]|['"]$/g, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

function tableId(raw: string): string | null {
  const value = objectName(raw).replace(/^:+/, '');
  if (!value || value.startsWith('@') || value.includes(':')) return null;
  return `TABLE:${value}`;
}

function stripSqlComments(sql: string): string {
  const chars = sql.split('');
  let quote: "'" | '"' | '`' | null = null;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < chars.length; index += 1) {
    const character = chars[index];
    if (lineComment) {
      if (character === '\n' || character === '\r') lineComment = false;
      else chars[index] = ' ';
      continue;
    }
    if (blockComment) {
      if (character === '*' && chars[index + 1] === '/') {
        chars[index] = ' ';
        chars[index + 1] = ' ';
        index += 1;
        blockComment = false;
      } else if (character !== '\n' && character !== '\r') chars[index] = ' ';
      continue;
    }
    if (quote) {
      if (character === quote) {
        if (chars[index + 1] === quote) index += 1;
        else quote = null;
      }
      continue;
    }
    if (character === '-' && chars[index + 1] === '-') {
      chars[index] = ' ';
      chars[index + 1] = ' ';
      index += 1;
      lineComment = true;
    } else if (character === '/' && chars[index + 1] === '*') {
      chars[index] = ' ';
      chars[index + 1] = ' ';
      index += 1;
      blockComment = true;
    } else if (character === "'" || character === '"' || character === '`') {
      quote = character;
    }
  }
  return chars.join('');
}

function maskSqlTokens(sql: string): string {
  const chars = stripSqlComments(sql).split('');
  let quote: "'" | '"' | '`' | null = null;
  for (let index = 0; index < chars.length; index += 1) {
    const character = chars[index];
    if (quote) {
      if (character === quote) {
        if (chars[index + 1] === quote) {
          chars[index] = ' ';
          chars[index + 1] = ' ';
          index += 1;
        } else {
          chars[index] = ' ';
          quote = null;
        }
      } else if (character !== '\n' && character !== '\r') chars[index] = ' ';
      continue;
    }
    if (character === "'" || character === '"' || character === '`') {
      chars[index] = ' ';
      quote = character;
    }
  }
  return chars.join('');
}

function findKeyword(text: string, keyword: string, from: number, end: number): number {
  const pattern = new RegExp(`\\b${keyword}\\b`, 'gi');
  pattern.lastIndex = from;
  const masked = maskSqlTokens(text);
  const match = pattern.exec(masked);
  return match && match.index < end ? match.index : -1;
}

function stripSqlLiterals(sql: string): string {
  return stripSqlComments(sql)
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/"(?:""|[^"])*"/g, '""');
}

function statementDetail(statement: string): string {
  return statement.replace(/\s+/g, ' ').trim().slice(0, 512);
}

function operationFor(statement: string): 'READ' | 'WRITE' | 'CALL' {
  const keyword = /^\s*(SELECT|WITH|INSERT|UPDATE|DELETE|MERGE|EXEC(?:UTE)?|CALL)\b/i
    .exec(stripSqlComments(statement))?.[1]
    ?.toUpperCase();
  if (keyword === 'SELECT' || keyword === 'WITH') return 'READ';
  if (keyword === 'EXEC' || keyword === 'EXECUTE' || keyword === 'CALL') return 'CALL';
  return 'WRITE';
}

function relationId(raw: string, sink: Sink, catalog: Set<string>): string | null {
  const value = objectName(raw).replace(/^:+/, '');
  if (!value || value.startsWith('@') || value.includes(':')) return null;
  const view = `VIEW:${value}`;
  if (sink.entities.has(view) || catalog.has(view)) return view;
  return `TABLE:${value}`;
}

function relationMatches(
  statement: string,
  pattern: RegExp,
  sink: Sink,
  catalog: Set<string>,
): string[] {
  const values: string[] = [];
  for (const match of stripSqlLiterals(statement).matchAll(pattern)) {
    const id = relationId(match[1] ?? '', sink, catalog);
    if (id && !values.includes(id)) values.push(id);
  }
  return values;
}

function statementRelations(
  statement: string,
  sink: Sink,
  catalog: Set<string>,
): Array<{ id: string; op: 'READ' | 'WRITE' }> {
  const operation = operationFor(statement);
  if (operation === 'CALL') return [];
  // Keep a non-identifier placeholder so `FROM :HOST JOIN T` cannot turn the
  // JOIN keyword into the apparent source relation.
  const clean = stripSqlLiterals(statement).replace(/:[A-Za-z_][A-Za-z0-9_-]*/g, '@HOST_VAR');
  const reads =
    operation === 'READ'
      ? [
          ...relationMatches(clean, /\bFROM\s+((?:\[[^\]]+\]|[A-Za-z0-9_$#.-])+)/gi, sink, catalog),
          ...relationMatches(clean, /\bJOIN\s+((?:\[[^\]]+\]|[A-Za-z0-9_$#.-])+)/gi, sink, catalog),
        ]
      : [
          ...relationMatches(
            clean,
            /\b(?:FROM|JOIN|USING)\s+((?:\[[^\]]+\]|[A-Za-z0-9_$#.-])+)/gi,
            sink,
            catalog,
          ),
        ];
  const writes =
    operation === 'READ'
      ? []
      : relationMatches(
          clean,
          /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO)\s+((?:\[[^\]]+\]|[A-Za-z0-9_$#.-])+)/gi,
          sink,
          catalog,
        );
  const aliases = new Map<string, string>();
  for (const m of clean.matchAll(/\b(?:FROM|JOIN)\s+([\w.$#-]+)\s+(?:AS\s+)?([\w$#-]+)/gi)) {
    if (
      m[1] &&
      m[2] &&
      !/^(?:SET|WHERE|JOIN|ON|LEFT|RIGHT|GROUP|ORDER|UNION|INNER|OUTER)$/i.test(m[2])
    )
      aliases.set('TABLE:' + objectName(m[2]), relationId(m[1], sink, catalog)!);
  }
  const target = /^\s*DELETE\s+(?!FROM\b)([\w.$#-]+)\s+FROM\b/i.exec(clean)?.[1];
  if (target) writes.push('TABLE:' + objectName(target));
  const physicalWrites = writes.map((w) => aliases.get(w) ?? w);
  const result: Array<{ id: string; op: 'READ' | 'WRITE' }> = physicalWrites.map((id) => ({
    id,
    op: 'WRITE',
  }));
  for (const id of reads) {
    if (!physicalWrites.includes(id) || /^\s*INSERT/i.test(clean)) result.push({ id, op: 'READ' });
  }
  return [...new Map(result.map((entry) => [`${entry.op}:${entry.id}`, entry])).values()];
}

function procedureCalls(statement: string): string[] {
  const values: string[] = [];
  const clean = stripSqlLiterals(statement);
  for (const match of clean.matchAll(
    /\b(?:EXEC(?:UTE)?|CALL)\s+(?:(?:\[([^\]]+)\])|([A-Za-z0-9_$#.-]+))/gi,
  )) {
    const raw = match[1] ?? match[2] ?? '';
    if (!raw || raw.startsWith('@')) continue;
    const name = objectName(raw);
    if (!name || name === 'SQL' || name === 'SP') continue;
    const id = `PROCEDURE:${name}`;
    if (!values.includes(id)) values.push(id);
  }
  return values;
}

function triggerEvents(header: string): string[] {
  const marker = /\b(?:AFTER|FOR|INSTEAD\s+OF)\b/i.exec(header);
  if (!marker || marker.index === undefined) return [];
  const remainder = header.slice(marker.index);
  const on = /\bON\b/i.exec(remainder);
  const actions = on?.index === undefined ? remainder : remainder.slice(0, on.index);
  return [...actions.matchAll(/\b(INSERT|UPDATE|DELETE)\b/gi)].map((match) =>
    match[1]!.toUpperCase(),
  );
}

function splitStatements(sql: string): Array<{ text: string; start: number; end: number }> {
  const result: Array<{ text: string; start: number; end: number }> = [];
  const masked = maskSqlTokens(sql);
  let depth = 0,
    start = 0;
  function finish(end: number) {
    const raw = sql.slice(start, end);
    const text = raw.trim();
    if (text)
      result.push({
        text,
        start: start + raw.length - raw.trimStart().length,
        end: start + raw.trimEnd().length,
      });
  }
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === '(') depth++;
    if (c === ')') depth = Math.max(0, depth - 1);
    if (depth) continue;
    if (c === ';') {
      finish(i);
      start = i + 1;
      continue;
    }
    if (c !== '\n') continue;
    const next = /^[ \t]*(GO|BEGIN|END|SELECT|WITH|INSERT|UPDATE|DELETE|MERGE|EXECUTE|EXEC|CALL)\b/i
      .exec(masked.slice(i + 1))?.[1]
      ?.toUpperCase();
    if (!next) continue;
    const current = masked.slice(start, i).trim();
    if (
      next === 'SELECT' &&
      ((/^INSERT\b/i.test(current) && !/\b(?:VALUES|SELECT)\b/i.test(current)) ||
        /\b(?:UNION(?:\s+ALL)?|AS)\s*$/i.test(current))
    )
      continue;
    finish(i);
    start = i + 1;
  }
  finish(sql.length);
  return result;
}

function scanSqlStatements(
  owner: string,
  sql: string,
  span: Span,
  sink: Sink,
  catalog: Set<string>,
  condition?: string,
  basePrefix = '',
): void {
  const ownerId =
    owner.toUpperCase().startsWith('PROGRAM:') ||
    owner.toUpperCase().startsWith('PROCEDURE:') ||
    owner.toUpperCase().startsWith('VIEW:') ||
    owner.toUpperCase().startsWith('TRIGGER:')
      ? owner.toUpperCase()
      : `PROGRAM:${owner.toUpperCase()}`;
  const ownerKind = ownerId.startsWith('VIEW:')
    ? 'view'
    : ownerId.startsWith('TRIGGER:')
      ? 'trigger'
      : ownerId.startsWith('PROGRAM:')
        ? 'program'
        : 'procedure';
  sink.entity(ownerId, ownerKind, ownerId.slice(ownerId.indexOf(':') + 1));
  for (const statement of splitStatements(sql)) {
    const cleanStatement = stripSqlComments(statement.text).trim();
    if (!cleanStatement) continue;
    if (/^(?:GO|BEGIN(?:\s+TRY)?|END(?:\s+TRY)?|END\s+TRANSACTION)$/i.test(cleanStatement))
      continue;
    const physicalPrefix = basePrefix + sql.slice(0, statement.start);
    const physicalStatement = basePrefix + sql.slice(0, statement.end);
    const physicalSpan = basePrefix
      ? {
          ...span,
          lineStart: span.lineStart + (physicalPrefix.match(/\n/g)?.length ?? 0),
          lineEnd: span.lineStart + (physicalStatement.match(/\n/g)?.length ?? 0),
          byteStart: (span.byteStart ?? 0) + Buffer.byteLength(physicalPrefix, 'utf8'),
          byteEnd: (span.byteStart ?? 0) + Buffer.byteLength(physicalStatement, 'utf8'),
          reasons: [...span.reasons],
        }
      : { ...span, reasons: [...span.reasons] };
    const maskedStatement = maskSqlTokens(cleanStatement);
    const dynamicStatement =
      /\bEXEC\s*\(\s*@/i.test(maskedStatement) ||
      /\bEXEC(?:UTE)?\s+@[A-Za-z_]/i.test(maskedStatement);
    if (dynamicStatement) {
      sink.diag(
        ownerId,
        'Dynamic SQL variable cannot be resolved to a database object',
        physicalSpan,
        'PARSE_FALLBACK',
      );
    }
    if (!/^(?:SELECT|WITH|INSERT|UPDATE|DELETE|MERGE|EXEC(?:UTE)?|CALL)\b/i.test(cleanStatement)) {
      sink.diag(
        ownerId,
        'SQL command is outside the structured extraction grammar',
        physicalSpan,
        'PARSE_FALLBACK',
      );
      continue;
    }
    const operation = operationFor(statement.text);
    const detail = statementDetail(cleanStatement);
    const statementSpan = physicalSpan;
    if (operation === 'CALL') {
      const calls = procedureCalls(statement.text);
      if (
        calls.length === 0 &&
        !dynamicStatement &&
        /\b(?:EXEC(?:UTE)?|CALL)\b/i.test(statement.text)
      ) {
        sink.diag(
          ownerId,
          'SQL execution target could not be structured',
          statementSpan,
          'PARSE_FALLBACK',
        );
      }
      for (const target of calls) {
        sink.entity(target, 'procedure', target.slice('PROCEDURE:'.length));
        sink.edge(ownerId, target, 'CALL', statementSpan, detail);
      }
      continue;
    }
    const relations = statementRelations(statement.text, sink, catalog);
    for (const relation of relations) {
      const target = relation.id;
      sink.entity(
        target,
        target.startsWith('VIEW:') ? 'view' : 'sybase_table',
        target.slice(target.indexOf(':') + 1),
      );
      sink.edge(
        ownerId,
        target,
        relation.op,
        statementSpan,
        detail,
        condition ? { condition } : undefined,
      );
    }
    if (
      !relations.length &&
      /\b(?:SELECT|INSERT|UPDATE|DELETE|MERGE|WITH)\b/i.test(statement.text)
    ) {
      sink.diag(
        ownerId,
        'SQL statement could not be mapped to a relation',
        statementSpan,
        'PARSE_FALLBACK',
      );
    }
  }
}

export interface SqlScanner {
  scanDdl(): void;
  esql(owner: string, text: string, span: Span): void;
  forSink(other: Sink): (owner: string, text: string, span: Span) => void;
}

export function createSqlScanner(ddlFiles: string[], _root: string, sink: Sink): SqlScanner {
  const root = resolve(_root);
  const catalog = new Set<string>();
  const reportPath = (filePath: string): string => {
    const value = relative(root, resolve(filePath)).replaceAll('\\', '/');
    return value;
  };
  function scanDdl(): void {
    // Build one catalog for the complete DDL input before parsing any body. This
    // lets a procedure in one file resolve a view declared in another file.
    for (const filePath of ddlFiles) {
      let catalogSource: FileText;
      try {
        catalogSource = readText(filePath);
      } catch {
        continue;
      }
      const catalogPattern =
        /\bCREATE\s+(?:(?:OR\s+(?:ALTER|REPLACE))\s+)?(VIEW|PROCEDURE|PROC|TRIGGER)\s+((?:\[[^\]]+\]|[A-Za-z0-9_$#.-])+)/gi;
      for (const match of maskSqlTokens(catalogSource.text).matchAll(catalogPattern)) {
        const kindText = (match[1] ?? '').toLowerCase();
        const kind: SqlObjectKind =
          kindText === 'view' ? 'view' : kindText === 'trigger' ? 'trigger' : 'procedure';
        const name = objectName(match[2] ?? '');
        const id = `${kind.toUpperCase()}:${name}`;
        catalog.add(id);
        sink.entity(id, kind, name);
      }
    }
    for (const filePath of ddlFiles) {
      let source: FileText;
      try {
        source = readText(filePath);
      } catch (error) {
        const empty: Span = {
          filePath: reportPath(filePath),
          lineStart: 1,
          lineEnd: 1,
          byteStart: 0,
          byteEnd: 0,
          copyChain: [],
          reasons: [],
        };
        sink.diag(filePath, `Unable to read DDL file ${String(error)}`, empty, 'PARSE_FALLBACK');
        continue;
      }
      const objectPattern =
        /\bCREATE\s+(?:(?:OR\s+(?:ALTER|REPLACE))\s+)?(VIEW|PROCEDURE|PROC|TRIGGER)\s+((?:\[[^\]]+\]|[A-Za-z0-9_$#.-])+)/gi;
      const matches = [...maskSqlTokens(source.text).matchAll(objectPattern)];
      if (matches.length === 0) {
        const fullSpan = spanFor(reportPath(filePath), source, 0, source.text.length);
        sink.diag(
          filePath,
          `No supported DDL object found in ${basename(filePath)}`,
          fullSpan,
          'PARSE_FALLBACK',
        );
        continue;
      }
      // Register every object first so references from a view or procedure can resolve to
      // another object declared later in the same DDL file.
      matches.forEach((match) => {
        const kindText = (match[1] ?? '').toLowerCase();
        const kind: SqlObjectKind =
          kindText === 'view' ? 'view' : kindText === 'trigger' ? 'trigger' : 'procedure';
        const name = objectName(match[2] ?? '');
        const id = `${kind.toUpperCase()}:${name}`;
        catalog.add(id);
        sink.entity(id, kind, name);
      });
      matches.forEach((match, index) => {
        const kindText = (match[1] ?? '').toLowerCase();
        const kind: SqlObjectKind =
          kindText === 'view' ? 'view' : kindText === 'trigger' ? 'trigger' : 'procedure';
        const rawName = match[2] ?? '';
        const name = objectName(rawName);
        const id = `${kind.toUpperCase()}:${name}`;
        const start = match.index ?? 0;
        const end = matches[index + 1]?.index ?? source.text.length;
        const span = spanFor(reportPath(filePath), source, start, end);
        sink.entity(id, kind, name);
        const bodyStart = findKeyword(source.text, 'AS', start + match[0].length, end);
        const body =
          bodyStart >= 0 && bodyStart < end
            ? source.text.slice(bodyStart + 2, end)
            : source.text.slice(start + match[0].length, end);
        if (kind === 'trigger') {
          const triggerHeader = maskSqlTokens(
            source.text.slice(start, Math.min(end, bodyStart >= 0 ? bodyStart : end)),
          );
          const events = [...new Set(triggerEvents(triggerHeader))];
          const eventAfterTable =
            /\b(AFTER|FOR|INSTEAD\s+OF)\s+(INSERT|UPDATE|DELETE)(?:\s*,\s*(INSERT|UPDATE|DELETE))*\s+ON\s+((?:\[[^\]]+\]|[A-Za-z0-9_$#.-])+)/i.exec(
              triggerHeader,
            );
          const eventOnTable =
            /\bON\s+((?:\[[^\]]+\]|[A-Za-z0-9_$#.-])+?)\s+(?:AFTER|FOR|INSTEAD\s+OF)\s+(INSERT|UPDATE|DELETE)/i.exec(
              triggerHeader,
            );
          const triggerTable = eventAfterTable?.[4] ?? eventOnTable?.[1] ?? '';
          const target = triggerTable ? tableId(triggerTable) : null;
          if (target) {
            sink.entity(target, 'sybase_table', target.slice('TABLE:'.length));
            const condition = events.join('|') || 'UNKNOWN';
            sink.edge(target, id, 'TRIGGER', span, `event ${condition}`, { condition });
          } else {
            sink.diag(
              id,
              'Trigger target or event condition could not be resolved',
              span,
              'PARSE_FALLBACK',
            );
          }
        }
        const triggerEvent =
          kind === 'trigger'
            ? triggerEvents(
                maskSqlTokens(
                  source.text.slice(start, Math.min(end, bodyStart >= 0 ? bodyStart : end)),
                ),
              ).join('|') || undefined
            : undefined;
        const physicalBodyPrefix = source.text.slice(
          start,
          bodyStart >= 0 && bodyStart < end ? bodyStart + 2 : start + match[0].length,
        );
        scanSqlStatements(id, body, span, sink, catalog, triggerEvent, physicalBodyPrefix);
      });
    }
  }

  function parseEsql(owner: string, text: string, span: Span, targetSink: Sink): void {
    const island = /^\s*EXEC\s+SQL\b([\s\S]*)\bEND-EXEC\s*\.?\s*$/i.exec(text);
    if (!island) {
      targetSink.diag(owner, 'Unterminated EXEC SQL island', span);
      return;
    }
    scanSqlStatements(owner, island[1] ?? '', span, targetSink, catalog);
  }

  function esql(owner: string, text: string, span: Span): void {
    parseEsql(owner, text, span, sink);
  }

  return {
    scanDdl,
    esql,
    forSink: (other: Sink) => (owner, text, span) => parseEsql(owner, text, span, other),
  };
}
