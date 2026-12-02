import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { Sink, Span } from './contract.ts';

type PhysicalLine = {
  text: string;
  line: number;
  lineEnd?: number;
  byteStart: number;
  byteEnd: number;
  filePath: string;
  copyChain: Span['copyChain'];
  reasons: string[];
};

type SourceContext = {
  owner: string;
  root: string;
  activeFiles: Set<string>;
  restrictCopyToRoot: boolean;
  copyChain: Span['copyChain'];
};

const FREE_OPTION = /@OPTIONS\s+[^\n]*\b(?:SRF|FORMAT)\s*\(\s*FREE\s*\)/i;
const PROGRAM_ID = /\bPROGRAM-ID\s*\.\s*([A-Z0-9_$-]+)/i;
// NetCOBOL accepts quoted copybook names and library-qualified members. Keep the
// terminator outside the member token so a replacing clause can contain periods.
const COPY_STATEMENT =
  /\bCOPY\s+((?:'[^']+'|"[^"]+"|[A-Z0-9_$./-]*[A-Z0-9_$/-]))(?:\s+(?:OF|IN)\s+((?:'[^']+'|"[^"]+"|[A-Z0-9_$./-]*[A-Z0-9_$/-])))?([\s\S]*?)(?:\.|$)/i;
const SQL_INCLUDE =
  /\bEXEC\s+SQL\s+INCLUDE\s+((?:'[^']+'|"[^"]+"|[A-Z0-9_$./-]*[A-Z0-9_$/-]))[\s\S]*?END-EXEC/i;
const COBOL_KEYWORDS = new Set([
  'ACCEPT',
  'CALL',
  'COPY',
  'DIVISION',
  'ELSE',
  'END-EXEC',
  'EXEC',
  'IF',
  'MOVE',
  'PERFORM',
  'PIC',
  'PROGRAM-ID',
  'SECTION',
  'TO',
  'VALUE',
  'WORKING-STORAGE',
]);

function spanFor(line: PhysicalLine, reasons = line.reasons): Span {
  return {
    filePath: line.filePath,
    lineStart: line.line,
    lineEnd: line.lineEnd ?? line.line,
    byteStart: line.byteStart,
    byteEnd: line.byteEnd,
    copyChain: line.copyChain.map((entry) => ({ ...entry })),
    reasons: [...reasons],
  };
}

function readPhysicalLines(
  filePath: string,
  root: string,
  copyChain: Span['copyChain'],
  reasons: string[],
): PhysicalLine[] {
  const bytes = readFileSync(filePath);
  const lines: PhysicalLine[] = [];
  let offset = 0;
  let lineNumber = 1;
  while (offset <= bytes.length) {
    const newline = bytes.indexOf(0x0a, offset);
    const byteEnd = newline < 0 ? bytes.length : newline;
    const raw = bytes.subarray(offset, byteEnd);
    const text = new TextDecoder().decode(raw).replace(/\r$/, '');
    lines.push({
      text,
      line: lineNumber,
      byteStart: offset,
      byteEnd,
      filePath: relative(root, filePath) || basename(filePath),
      copyChain,
      reasons,
    });
    if (newline < 0) break;
    offset = newline + 1;
    lineNumber += 1;
  }
  return lines;
}

function normalizeMember(member: string): string {
  return member
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .toUpperCase();
}

function relativePath(root: string, path: string): string {
  return relative(root, path) || '.';
}

function candidateNames(member: string): string[] {
  const clean = member.replace(/^['"]|['"]$/g, '');
  const ext = extname(clean);
  return ext ? [clean] : [clean, `${clean}.cpy`, `${clean}.CPY`, `${clean}.copy`, `${clean}.COPY`];
}

function resolveCopy(
  member: string,
  ownerFile: string,
  directories: string[],
  library?: string,
): string | null {
  const names = candidateNames(member);
  const search = [dirname(ownerFile), ...directories].flatMap((directory) =>
    library ? [resolve(directory, library), directory] : [directory],
  );
  for (const directory of search) {
    for (const name of names) {
      const path = resolve(directory, name);
      if (existsSync(path)) {
        try {
          return realpathSync(path);
        } catch {
          return path;
        }
      }
    }
  }
  return null;
}

function stripFixedFormat(text: string, free: boolean): { text: string; ignored: boolean } {
  if (free) {
    const comment = text.indexOf('*>');
    return {
      text: comment >= 0 ? text.slice(0, comment) : text,
      ignored: text.trimStart().startsWith('*>'),
    };
  }
  const fixedColumns = text.length >= 8 && /^[ 0-9]{6}[ *\-/+Dd-]/.test(text);
  if (fixedColumns) {
    const indicator = text[6];
    if (indicator === '*' || indicator === '/' || indicator === 'D' || indicator === 'd') {
      return { text: '', ignored: true };
    }
    return { text: text.slice(7, 72), ignored: false };
  }
  return { text, ignored: false };
}

function applyReplacing(text: string, clause: string): string {
  const pairs: Array<[string, string]> = [];
  const pseudo = /==([^=]+)==\s+BY\s+==([^=]*)==/gi;
  for (const match of clause.matchAll(pseudo)) {
    const from = match[1];
    const to = match[2];
    if (from !== undefined && to !== undefined) pairs.push([from, to]);
  }
  const bare = /\b([A-Z0-9_$-]+)\s+BY\s+([A-Z0-9_$-]+)/gi;
  for (const match of clause.matchAll(bare)) {
    const from = match[1];
    const to = match[2];
    if (from !== undefined && to !== undefined) pairs.push([from, to]);
  }
  let result = text;
  for (const [from, to] of pairs) {
    result = result.replace(
      new RegExp(`(?<![A-Z0-9_$-])${escapeRegExp(from)}(?![A-Z0-9_$-])`, 'gi'),
      to,
    );
  }
  return result;
}

function applyCopyTransforms(text: string, clause: string): string {
  const disjoining = [...clause.matchAll(/\bDISJOINING\s+([A-Z0-9_$-]+)/gi)]
    .map((match) => match[1])
    .filter((value): value is string => value !== undefined);
  let result = text;
  for (const token of disjoining) {
    const escaped = escapeRegExp(token);
    result = result.replace(new RegExp(`(?<![A-Z0-9_$-])${escaped}-`, 'gi'), '');
  }
  result = applyReplacing(result, clause);
  for (const match of clause.matchAll(/\bJOINING\s+([A-Z0-9_$-]+)\s+AS\s+(PREFIX|SUFFIX)\b/gi)) {
    const token = match[1];
    const side = match[2]?.toUpperCase();
    if (!token || !side) continue;
    const separator = '-';
    const identifier = /[A-Z]/i;
    result = result.replace(/\b[A-Z][A-Z0-9_$-]*\b/gi, (value) => {
      if (
        !identifier.test(value) ||
        COBOL_KEYWORDS.has(value.toUpperCase()) ||
        value.toUpperCase() === token.toUpperCase()
      )
        return value;
      if (
        side === 'PREFIX' &&
        !value.toUpperCase().startsWith(`${token.toUpperCase()}${separator}`)
      ) {
        return `${token}${separator}${value}`;
      }
      if (
        side === 'SUFFIX' &&
        !value.toUpperCase().endsWith(`${separator}${token.toUpperCase()}`)
      ) {
        return `${value}${separator}${token}`;
      }
      return value;
    });
  }
  return result;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isQuotedAt(text: string, index: number): boolean {
  let quote = '';
  for (let i = 0; i < index; i += 1) {
    const char = text[i];
    if ((char === "'" || char === '"') && (i === 0 || text[i - 1] !== '\\')) {
      if (quote === '') quote = char;
      else if (quote === char) {
        if (text[i + 1] === char) i += 1;
        else quote = '';
      }
    }
  }
  return quote !== '';
}

function findEndExec(text: string, from: number): number {
  const pattern = /\bEND-EXEC\b/gi;
  pattern.lastIndex = from;
  for (;;) {
    const match = pattern.exec(text);
    if (!match) return -1;
    if (!isQuotedAt(text, match.index)) return match.index + match[0].length;
  }
}

function logicalText(lines: PhysicalLine[], free: boolean): string {
  return lines.map((line) => stripFixedFormat(line.text, free).text.trimEnd()).join('\n');
}

function sourceSpan(lines: PhysicalLine[], start: number, end: number): Span {
  const first = lines[start] ?? lines[0];
  const last = lines[Math.max(start, end - 1)] ?? first;
  if (!first || !last) {
    return {
      filePath: '',
      lineStart: 0,
      lineEnd: 0,
      byteStart: 0,
      byteEnd: 0,
      copyChain: [],
      reasons: [],
    };
  }
  return {
    filePath: first.filePath,
    lineStart: first.line,
    lineEnd: last.lineEnd ?? last.line,
    byteStart: first.byteStart,
    byteEnd: last.byteEnd,
    copyChain: first.copyChain.map((entry) => ({ ...entry })),
    reasons: [...new Set(lines.slice(start, end).flatMap((line) => line.reasons))],
  };
}

function cicsProgramArgument(tail: string): { literal?: string; expression?: string } | null {
  const marker = /\bPROGRAM\s*\(/i.exec(tail);
  if (!marker || marker.index === undefined) return null;
  const open = tail.indexOf('(', marker.index);
  let depth = 1;
  let quote = '';
  for (let index = open + 1; index < tail.length; index += 1) {
    const character = tail[index];
    if (quote) {
      if (character === quote) {
        if (tail[index + 1] === quote) index += 1;
        else quote = '';
      }
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (character === '(') depth += 1;
    if (character !== ')') continue;
    depth -= 1;
    if (depth !== 0) continue;
    const argument = tail.slice(open + 1, index).trim();
    const literal = /^(?:'([^']*)'|"([^"]*)")$/.exec(argument);
    return literal ? { literal: literal[1] ?? literal[2] ?? '' } : { expression: argument };
  }
  return null;
}

function emitCicsCalls(owner: string, island: string, span: Span, sink: Sink): void {
  // LINK and XCTL transfer control to another CICS program. Keep the CICS
  // island out of the ordinary COBOL CALL pass, but retain a located edge for
  // literal targets and an explicit unknown edge for variable targets.
  for (const match of island.matchAll(/\b(LINK|XCTL)\b/gi)) {
    const verb = match[1]?.toUpperCase() ?? 'LINK';
    const tail = island.slice((match.index ?? 0) + match[0].length);
    const program = cicsProgramArgument(tail);
    if (!program) {
      sink.diag(
        owner,
        `EXEC CICS ${verb} program target could not be resolved`,
        span,
        'PARSE_FALLBACK',
      );
      continue;
    }
    if (program.literal !== undefined) {
      const target = `PROGRAM:${program.literal.toUpperCase()}`;
      sink.entity(target, 'program', program.literal.toUpperCase());
      sink.edge(owner, target, 'CALL', span, `EXEC CICS ${verb} PROGRAM(${program.literal})`, {
        status: 'resolved',
      });
      continue;
    }
    if (program.expression) {
      const name = program.expression.replace(/\s+/g, ' ').slice(0, 128).toUpperCase();
      const target = `UNKNOWN:CICS:${owner}:${name}`;
      sink.entity(target, 'program', `${name} (unknown CICS target)`);
      sink.edge(owner, target, 'CALL', span, `EXEC CICS ${verb} PROGRAM(${name})`, {
        status: 'unknown',
      });
    }
  }
}

function emitSqlAndIslands(
  lines: PhysicalLine[],
  free: boolean,
  owner: string,
  sql: (owner: string, text: string, span: Span) => void,
  sink: Sink,
): void {
  const text = logicalText(lines, free);
  const exec = /\bEXEC\s+(SQL|CICS)\b/gi;
  for (;;) {
    const match = exec.exec(text);
    if (!match || match.index === undefined) break;
    const kind = match[1]?.toUpperCase();
    const end = findEndExec(text, exec.lastIndex);
    if (end < 0) {
      const line =
        lines[Math.min(lines.length - 1, text.slice(0, match.index).split('\n').length - 1)];
      if (line)
        sink.diag(
          owner,
          `Unterminated EXEC ${kind ?? 'statement'}`,
          spanFor(line),
          'PARSE_FALLBACK',
        );
      break;
    }
    const before = text.slice(0, match.index).split('\n').length - 1;
    const after = text.slice(0, end).split('\n').length;
    const islandSpan = sourceSpan(lines, before, Math.min(after, lines.length));
    const island = text.slice(match.index, end);
    if (kind === 'SQL') sql(owner, island, islandSpan);
    if (kind === 'CICS') emitCicsCalls(owner, island, islandSpan, sink);
    exec.lastIndex = end;
  }
}

function maskCobolIslands(lines: PhysicalLine[]): PhysicalLine[] {
  if (lines.length === 0) return lines;
  const text = lines.map((line) => line.text).join('\n');
  const mask = new Uint8Array(text.length);
  const exec = /\bEXEC\s+(?:SQL|CICS)\b/gi;
  for (;;) {
    const match = exec.exec(text);
    if (!match || match.index === undefined) break;
    const end = findEndExec(text, exec.lastIndex);
    const finish = end < 0 ? text.length : end;
    for (let index = match.index; index < finish; index += 1) {
      if (text[index] !== '\n') mask[index] = 1;
    }
    exec.lastIndex = finish;
    if (end < 0) break;
  }
  const masked: PhysicalLine[] = [];
  let offset = 0;
  for (const line of lines) {
    const end = offset + line.text.length;
    const characters = line.text.split('');
    let changed = false;
    for (let index = offset; index < end; index += 1) {
      if (mask[index] === 1) {
        characters[index - offset] = ' ';
        changed = true;
      }
    }
    const value = characters.join('');
    masked.push(changed ? { ...line, text: value } : line);
    offset = end + 1;
  }
  return masked;
}

function hasUnclosedQuote(text: string): boolean {
  let quote = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char !== "'" && char !== '"') continue;
    if (quote === '') {
      quote = char;
    } else if (quote === char) {
      if (text[index + 1] === char) index += 1;
      else quote = '';
    }
  }
  return quote !== '';
}

function joinLiteralContinuations(lines: PhysicalLine[]): PhysicalLine[] {
  const joined: PhysicalLine[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const first = lines[index];
    if (!first) continue;
    if (!hasUnclosedQuote(first.text)) {
      joined.push(first);
      continue;
    }
    let text = first.text;
    let last = first;
    while (hasUnclosedQuote(text) && index + 1 < lines.length) {
      const next = lines[index + 1];
      if (!next) break;
      index += 1;
      text = `${text.trimEnd()}${next.text.trimStart()}`;
      last = next;
    }
    joined.push({
      ...first,
      text,
      byteEnd: last.byteEnd,
      lineEnd: last.lineEnd ?? last.line,
      reasons: [...first.reasons, 'continued literal'],
    });
  }
  return joined;
}

function splitCobolStatements(text: string): Array<{ text: string; start: number; end: number }> {
  const statements: Array<{ text: string; start: number; end: number }> = [];
  let quote = '';
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "'" || char === '"') {
      if (quote === '') quote = char;
      else if (quote === char) {
        if (text[index + 1] === char) index += 1;
        else quote = '';
      }
      continue;
    }
    if (char !== '.' || quote !== '') continue;
    const value = text.slice(start, index + 1).trim();
    if (value) statements.push({ text: value, start, end: index + 1 });
    start = index + 1;
  }
  const tail = text.slice(start).trim();
  if (tail) statements.push({ text: tail, start, end: text.length });
  return statements.length > 0 ? statements : [{ text, start: 0, end: text.length }];
}

function maskCobolStrings(text: string): string {
  const characters = text.split('');
  let quote = '';
  for (let index = 0; index < characters.length; index += 1) {
    const char = characters[index];
    if (char !== "'" && char !== '"') {
      if (quote !== '') characters[index] = ' ';
      continue;
    }
    if (quote === '') {
      quote = char;
    } else if (quote === char) {
      if (characters[index + 1] === char) {
        characters[index + 1] = ' ';
        index += 1;
      } else {
        quote = '';
      }
    }
  }
  return characters.join('');
}

function parseCopyClause(
  line: PhysicalLine,
  text: string,
  ownerFile: string,
  owner: string,
  directories: string[],
  sink: Sink,
  context: SourceContext,
  process: (path: string, member: string, callSpan: Span, replacements: string) => void,
): boolean {
  // A literal may contain the words COPY or EXEC SQL. Match the original text
  // so quoted member names remain valid, then reject matches inside literals.
  const sqlInclude = SQL_INCLUDE.exec(text);
  const copy = COPY_STATEMENT.exec(text);
  const match = sqlInclude && !isQuotedAt(text, sqlInclude.index)
    ? sqlInclude
    : copy && !isQuotedAt(text, copy.index)
      ? copy
      : null;
  if (!match) return false;
  const member = normalizeMember(match[1] ?? '');
  if (!member) return false;
  const library = normalizeMember(match[2] ?? '');
  const lookupMember = library ? `${library}/${member}` : member;
  const callSpan = spanFor(line, ['copy directive', ...(sqlInclude ? ['EXEC SQL INCLUDE'] : [])]);
  if (
    context.restrictCopyToRoot &&
    (isAbsolute(lookupMember) || lookupMember.split('/').includes('..'))
  ) {
    sink.diag(owner, 'COPY member is outside repository scope', callSpan, 'COPY_OUT_OF_SCOPE');
    return true;
  }
  const selected = resolveCopy(member, ownerFile, directories, library);
  if (selected && context.restrictCopyToRoot && !selected.startsWith(context.root + sep)) {
    sink.diag(owner, 'COPY target is outside repository scope', callSpan, 'COPY_OUT_OF_SCOPE');
    return true;
  }
  sink.copy({
    owner,
    member: lookupMember,
    directories: [dirname(ownerFile), ...directories].map((path) =>
      relativePath(context.root, path),
    ),
    selected: selected ? relativePath(context.root, selected) : null,
    span: callSpan,
  });
  if (!selected) {
    sink.diag(owner, `COPY member ${member} was not found`, callSpan, 'COPY_NOT_FOUND');
    return true;
  }
  process(selected, lookupMember, callSpan, match[3] ?? '');
  return true;
}

function scanFile(
  path: string,
  context: SourceContext,
  copyPaths: string[],
  sink: Sink,
  sql: (owner: string, text: string, span: Span) => void,
  parentCall?: Span,
  member?: string,
  replacements = '',
): PhysicalLine[] {
  const resolved = realpathSync(path);
  if (context.activeFiles.has(resolved)) {
    const cycleLine = parentCall ?? {
      filePath: relativePath(context.root, resolved),
      lineStart: 1,
      lineEnd: 1,
      byteStart: 0,
      byteEnd: 0,
      copyChain: context.copyChain,
      reasons: [],
    };
    sink.diag(context.owner, `COPY cycle detected at ${resolved}`, cycleLine, 'COPY_CYCLE');
    return [];
  }
  context.activeFiles.add(resolved);
  const rawLines = readPhysicalLines(
    resolved,
    context.root,
    context.copyChain,
    member ? [`expanded COPY ${member}`] : [],
  );
  const initialFree = rawLines.some(
    (line) =>
      FREE_OPTION.test(line.text) || /(?:>>\s*)?SOURCE\s+FORMAT\s+IS\s+FREE/i.test(line.text),
  );
  const expanded: PhysicalLine[] = [];
  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
    const rawLine = rawLines[lineIndex];
    if (!rawLine) continue;
    let sourceLine = rawLine;
    const multilineInclude =
      /\bEXEC\s+SQL\s+INCLUDE\b/i.test(rawLine.text) && !/\bEND-EXEC\b/i.test(rawLine.text);
    const multilineCopy =
      /\bCOPY\s+[A-Z0-9_$./-]+\b/i.test(rawLine.text) && !/\.\s*$/.test(rawLine.text);
    if (multilineInclude || multilineCopy) {
      let merged = rawLine.text;
      let endLine = rawLine;
      for (let nextIndex = lineIndex + 1; nextIndex < rawLines.length; nextIndex += 1) {
        const next = rawLines[nextIndex];
        if (!next) continue;
        merged += `\n${next.text}`;
        endLine = next;
        lineIndex = nextIndex;
        if (/\bEND-EXEC\b/i.test(merged)) break;
      }
      sourceLine = { ...rawLine, text: merged, byteEnd: endLine.byteEnd, lineEnd: endLine.line };
    }
    const formatted = stripFixedFormat(sourceLine.text, initialFree);
    if (formatted.ignored) continue;
    const transformed = replacements
      ? applyCopyTransforms(formatted.text, replacements)
      : formatted.text;
    const line = {
      ...sourceLine,
      text: transformed,
      reasons: replacements ? [...sourceLine.reasons, 'COPY text transform'] : sourceLine.reasons,
    };
    const handled = parseCopyClause(
      line,
      line.text,
      resolved,
      context.owner,
      copyPaths,
      sink,
      context,
      (child, childMember, callSpan, childReplacements) => {
        const chain = [
          ...context.copyChain,
          { member: childMember, filePath: callSpan.filePath, line: callSpan.lineStart },
        ];
        const childContext: SourceContext = {
          ...context,
          activeFiles: new Set(context.activeFiles),
          copyChain: chain,
        };
        expanded.push(
          ...scanFile(
            child,
            childContext,
            copyPaths,
            sink,
            sql,
            callSpan,
            childMember,
            childReplacements,
          ),
        );
      },
    );
    if (!handled) expanded.push(line);
  }
  context.activeFiles.delete(resolved);
  return expanded;
}

function extractProgram(
  lines: PhysicalLine[],
  file: string,
  sink: Sink,
): { owner: string; ownerLine: PhysicalLine } {
  let program = basename(file, extname(file)).toUpperCase();
  let ownerLine: PhysicalLine = lines[0] ?? {
    text: '',
    line: 1,
    byteStart: 0,
    byteEnd: 0,
    filePath: basename(file),
    copyChain: [],
    reasons: [],
  };
  for (const line of lines) {
    const stripped = stripFixedFormat(line.text, false).text;
    const match = PROGRAM_ID.exec(stripped);
    if (match?.[1]) {
      program = match[1].toUpperCase();
      ownerLine = line;
      break;
    }
  }
  const owner = `PROGRAM:${program}`;
  sink.entity(owner, 'program', program);
  sink.entity(sink.appId, 'app', sink.appId);
  sink.edge(
    sink.appId,
    owner,
    'INCLUDE',
    spanFor(ownerLine, ['PROGRAM-ID']),
    `PROGRAM-ID ${program}`,
    { status: 'resolved' },
  );
  return { owner, ownerLine };
}

type ScopedLine = {
  line: PhysicalLine;
  scope: string;
  branchDepth: number;
  order: number;
  inProcedure: boolean;
};

function procedureLabel(text: string): string | null {
  const clean = text.trim();
  const match =
    /^([A-Z][A-Z0-9_$-]*)\s+(?:SECTION\s*)?\.$/i.exec(clean) ??
    /^([A-Z][A-Z0-9_$-]*)\s+SECTION\s*\.?$/i.exec(clean);
  const value = match?.[1]?.toUpperCase();
  if (
    !value ||
    [
      'ACCEPT',
      'ADD',
      'CALL',
      'CLOSE',
      'COMPUTE',
      'CONTINUE',
      'COPY',
      'DECLARATIVES',
      'DELETE',
      'DISPLAY',
      'DIVISION',
      'ELSE',
      'END-DECLARATIVES',
      'END-IF',
      'ENTRY',
      'EXIT',
      'GOBACK',
      'IF',
      'MOVE',
      'NEXT',
      'OPEN',
      'PERFORM',
      'PROCEDURE',
      'READ',
      'RETURN',
      'START',
      'STOP',
      'STRING',
      'SUBTRACT',
      'UNSTRING',
      'WRITE',
    ].includes(value)
  )
    return null;
  return value;
}

function scopeId(owner: string, scope: string): string {
  return scope === 'PROGRAM' ? owner : `PROC:${owner.slice('PROGRAM:'.length)}:${scope}`;
}

type ValueState = {
  kind: 'known' | 'candidate' | 'unknown';
  values: Set<string>;
  evidence: Span[];
};

const MAX_REACHING_EVIDENCE = 128;

type BranchFrame = {
  before: Map<string, ValueState>;
  thenState?: Map<string, ValueState>;
  hasElse: boolean;
};

function cloneValueState(state: ValueState): ValueState {
  return { kind: state.kind, values: new Set(state.values), evidence: [...state.evidence] };
}

function spanKey(span: Span): string {
  return JSON.stringify([
    span.filePath,
    span.lineStart,
    span.lineEnd,
    span.byteStart,
    span.byteEnd,
    span.copyChain,
  ]);
}

function mergeEvidence(left: Span[], right: Span[]): Span[] {
  const result: Span[] = [];
  const seen = new Set<string>();
  for (const values of [left, right]) {
    for (const evidence of values) {
      const key = spanKey(evidence);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(evidence);
      if (result.length >= MAX_REACHING_EVIDENCE) return result;
    }
  }
  return result;
}

function cloneState(state: Map<string, ValueState>): Map<string, ValueState> {
  return new Map([...state].map(([key, value]) => [key, cloneValueState(value)]));
}

function mergeValueStates(left: ValueState | undefined, right: ValueState | undefined): ValueState {
  const evidence = mergeEvidence(left?.evidence ?? [], right?.evidence ?? []);
  if (!left || !right || left.kind === 'unknown' || right.kind === 'unknown') {
    return { kind: 'unknown', values: new Set(), evidence };
  }
  const values = new Set([...left.values, ...right.values]);
  return { kind: values.size === 1 ? 'known' : 'candidate', values, evidence };
}

function mergeStates(
  left: Map<string, ValueState>,
  right: Map<string, ValueState>,
): Map<string, ValueState> {
  const keys = new Set([...left.keys(), ...right.keys()]);
  const result = new Map<string, ValueState>();
  for (const key of keys) result.set(key, mergeValueStates(left.get(key), right.get(key)));
  return result;
}

function makeScopedLines(lines: PhysicalLine[], owner: string, sink: Sink): ScopedLine[] {
  const result: ScopedLine[] = [];
  let scope = 'PROGRAM';
  let branchDepth = 0;
  const hasProcedureDivision = lines.some((line) => /\bPROCEDURE\s+DIVISION\b/i.test(line.text));
  let inProcedure = !hasProcedureDivision;
  let order = 0;
  for (const line of joinLiteralContinuations(lines)) {
    const clean = line.text.replace(/\*>.*$/, '');
    if (/\bPROCEDURE\s+DIVISION\b/i.test(clean)) {
      inProcedure = true;
      scope = 'PROGRAM';
      branchDepth = 0;
    }
    const label = inProcedure ? procedureLabel(clean) : null;
    if (label) {
      scope = label;
      const target = scopeId(owner, scope);
      sink.entity(target, 'procedure', scope);
      sink.edge(
        owner,
        target,
        'INCLUDE',
        spanFor(line, ['procedure boundary']),
        `procedure ${scope}`,
        { status: 'resolved' },
      );
    }
    const upper = maskCobolStrings(clean).toUpperCase();
    if (/\bEND-IF\b/.test(upper)) branchDepth = Math.max(0, branchDepth - 1);
    const scoped = { line, scope, branchDepth, order, inProcedure };
    result.push(scoped);
    order += 1;
    if (/\bIF\b/.test(upper) && !/\bEND-IF\b/.test(upper)) branchDepth += 1;
  }
  return result;
}

function extractProceduresAndCalls(lines: PhysicalLine[], owner: string, sink: Sink): void {
  const scopedLines = makeScopedLines(maskCobolIslands(lines), owner, sink);
  const scopedStatements = scopedLines.flatMap((scopedLine) =>
    splitCobolStatements(scopedLine.line.text).map((statement) => ({
      ...scopedLine,
      line: {
        ...scopedLine.line,
        text: statement.text,
        byteStart:
          scopedLine.line.byteStart +
          Buffer.byteLength(scopedLine.line.text.slice(0, statement.start)),
        byteEnd:
          scopedLine.line.byteStart +
          Buffer.byteLength(scopedLine.line.text.slice(0, statement.end)),
      },
    })),
  );
  let activeScope = '';
  let state = new Map<string, ValueState>();
  const branchStack: BranchFrame[] = [];
  let evaluateDepth = 0;

  for (const scopedLine of scopedStatements) {
    const { line, scope, inProcedure } = scopedLine;
    if (!inProcedure) continue;
    if (activeScope !== scope) {
      activeScope = scope;
      state = new Map<string, ValueState>();
      branchStack.length = 0;
      evaluateDepth = 0;
    }
    const clean = line.text.replace(/\*>.*$/, '');
    const span = spanFor(line);
    const source = scopeId(owner, scope);
    const lexical = maskCobolStrings(clean);
    const upper = lexical.toUpperCase();
    if (/\bEND-EVALUATE\b/.test(upper)) evaluateDepth = Math.max(0, evaluateDepth - 1);
    if (/\bEND-IF\b/.test(upper)) {
      const frame = branchStack.pop();
      if (frame)
        state = mergeStates(frame.thenState ?? state, frame.hasElse ? state : frame.before);
    }
    if (/\bELSE\b/.test(upper)) {
      const frame = branchStack.at(-1);
      if (frame && !frame.hasElse) {
        frame.thenState = cloneState(state);
        frame.hasElse = true;
        state = cloneState(frame.before);
      }
    }
    if (/\bIF\b/.test(upper) && !/\bEND-IF\b/.test(upper)) {
      branchStack.push({ before: cloneState(state), hasElse: false });
    }
    const evaluateLine = /\bEVALUATE\b/.test(upper);
    if (evaluateLine) evaluateDepth += 1;
    const redefine = /\b([A-Z0-9_$-]+)\s+REDEFINES\s+([A-Z0-9_$-]+)/i.exec(lexical);
    if (redefine?.[2]) {
      state.set(redefine[2].toUpperCase(), {
        kind: 'unknown',
        values: new Set(),
        evidence: [span],
      });
    }
    const moveKeyword = /\bMOVE\s+/i.exec(lexical);
    const move = moveKeyword
      ? /^MOVE\s+(['"])(.*?)\1\s+TO\s+([A-Z0-9_$-]+)/i.exec(clean.slice(moveKeyword.index))
      : null;
    const writeKeyword = /\b(?:MOVE|COMPUTE|STRING|UNSTRING)\b/i.exec(lexical);
    const nonLiteralMove = writeKeyword
      ? /^(?:MOVE|COMPUTE|STRING|UNSTRING)\b[\s\S]*?\bTO\s+([A-Z0-9_$-]+)/i.exec(
          clean.slice(writeKeyword.index),
        )
      : null;
    const acceptKeyword = /\bACCEPT\s+/i.exec(lexical);
    const accept = acceptKeyword
      ? /^ACCEPT\s+([A-Z0-9_$-]+)/i.exec(clean.slice(acceptKeyword.index))
      : null;
    const assigned = move?.[3] ?? (nonLiteralMove?.[1] && !move ? nonLiteralMove[1] : accept?.[1]);
    if (assigned) {
      const variable = assigned.toUpperCase();
      if (move?.[2] !== undefined && evaluateDepth === 0 && !/\bWHEN\b/.test(upper)) {
        state.set(variable, {
          kind: 'known',
          values: new Set([move[2].toUpperCase()]),
          evidence: [span],
        });
      } else {
        state.set(variable, { kind: 'unknown', values: new Set(), evidence: [span] });
      }
    }
    const entryKeyword = /\bENTRY\s+/i.exec(lexical);
    const entry = entryKeyword
      ? /^ENTRY\s+(['"])(.*?)\1/i.exec(clean.slice(entryKeyword.index))
      : null;
    if (entry?.[2]) {
      const name = entry[2].toUpperCase();
      const target = `ENTRY:${owner.slice('PROGRAM:'.length)}:${name}`;
      sink.entity(target, 'procedure', name);
      sink.edge(source, target, 'CALL', span, `ENTRY ${name}`, { status: 'resolved' });
    }
    const performKeyword = /\bPERFORM\s+/i.exec(lexical);
    const perform = performKeyword
      ? /^PERFORM\s+([A-Z0-9_$-]+)/i.exec(clean.slice(performKeyword.index))
      : null;
    if (perform?.[1] && !/^VARYING$/i.test(perform[1])) {
      const procedure = perform[1].toUpperCase();
      const target = scopeId(owner, procedure);
      sink.entity(target, 'procedure', procedure);
      sink.edge(source, target, 'CALL', span, `PERFORM ${procedure}`, { status: 'resolved' });
    }
    const callKeyword = /\bCALL\s+/i.exec(lexical);
    const call = callKeyword
      ? /^CALL\s+((['"])(.*?)\2|[A-Z0-9_$-]+)/i.exec(clean.slice(callKeyword.index))
      : null;
    if (!call?.[1]) continue;
    const operand = call[1];
    const literal = call[3];
    if (literal !== undefined) {
      const target = `PROGRAM:${literal.toUpperCase()}`;
      sink.entity(target, 'program', literal.toUpperCase());
      sink.edge(source, target, 'CALL', span, `CALL ${literal}`, { status: 'resolved' });
      continue;
    }
    const variable = operand.toUpperCase();
    const value = state.get(variable);
    if (!value || value.kind === 'unknown' || evaluateDepth > 0) {
      const target = `UNKNOWN:CALL:${source}:${variable}`;
      sink.entity(target, 'program', `${variable} (unknown)`);
      sink.edge(source, target, 'CALL', span, `CALL ${variable} could not be resolved`, {
        status: 'unknown',
        assignments: value?.evidence ?? [],
      });
    } else if (value.kind === 'candidate') {
      for (const candidate of value.values) {
        const target = `PROGRAM:${candidate}`;
        sink.entity(target, 'program', candidate);
        sink.edge(source, target, 'CALL', span, `CALL ${variable} => ${candidate}`, {
          status: 'candidate',
          assignments: value.evidence,
        });
      }
    } else {
      const resolved = [...value.values][0] ?? variable;
      const target = `PROGRAM:${resolved}`;
      sink.entity(target, 'program', resolved);
      sink.edge(source, target, 'CALL', span, `CALL ${variable} => ${resolved}`, {
        status: 'resolved',
        assignments: value.evidence,
      });
    }
  }
}

export function scanCobol(
  file: string,
  root: string,
  copyPaths: string[],
  sink: Sink,
  sql: (owner: string, text: string, span: Span) => void,
  restrictCopyToRoot = false,
): void {
  const absolute = resolve(root, file);
  const rootPath = realpathSync(root);
  const context: SourceContext = {
    owner: '',
    root: rootPath,
    restrictCopyToRoot,
    activeFiles: new Set<string>(),
    copyChain: [],
  };
  const initialLines = readPhysicalLines(realpathSync(absolute), rootPath, [], []);
  const initialProgram = extractProgram(initialLines, absolute, sink);
  context.owner = initialProgram.owner;
  const lines = scanFile(
    absolute,
    context,
    copyPaths.map((path) => resolve(root, path)),
    sink,
    sql,
  );
  const free = lines.some(
    (line) =>
      FREE_OPTION.test(line.text) || /(?:>>\s*)?SOURCE\s+FORMAT\s+IS\s+FREE/i.test(line.text),
  );
  emitSqlAndIslands(lines, free, initialProgram.owner, sql, sink);
  extractProceduresAndCalls(lines, initialProgram.owner, sink);
}
