import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { after, test } from 'node:test';
import { scanCobol } from '../cobol.ts';
import type { Entity, Sink, Span } from '../contract.ts';

const roots: string[] = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function fixture(prefix: string): { root: string; path: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  const path = join(root, 'main.cob');
  return { root, path };
}

function makeSink() {
  const entities = new Map<string, Entity>();
  const edges: Array<{
    from: string;
    to: string;
    op: string;
    span: Span;
    detail: string;
    status?: string;
  }> = [];
  const diagnostics: Array<{ object: string; code?: string; span: Span }> = [];
  const copies: Array<{ member: string; selected: string | null }> = [];
  const sink: Sink = {
    appId: 'APP-TEST',
    entities,
    entity(id, kind, label = id) {
      entities.set(id, { id, kind, label, wave: 'W?', subtitle: '' });
      return id;
    },
    edge(from, to, op, span, detail, options) {
      edges.push({ from, to, op, span, detail, status: options?.status });
    },
    diag(object, _message, span, code) {
      diagnostics.push({ object, span, code });
    },
    copy(context) {
      copies.push({ member: context.member, selected: context.selected });
    },
  };
  return { sink, entities, edges, diagnostics, copies };
}

test('extracts ENTRY and maps CICS transfers while keeping island text out of COBOL calls', () => {
  const { root, path } = fixture('factory-cobol-island-');
  writeFileSync(
    path,
    [
      '@OPTIONS SRF(FREE)',
      'PROGRAM-ID. ISLAND.',
      'PROCEDURE DIVISION.',
      'ENTRY "ALT-ENTRY" USING ARG.',
      "EXEC SQL SELECT 'END-EXEC' FROM dbo.t WHERE note = 'CALL SQL-FAKE' END-EXEC.",
      "EXEC CICS LINK PROGRAM('CICS-FAKE') END-EXEC.",
      'EXEC CICS XCTL PROGRAM(CICS-TARGET) END-EXEC.',
      'DISPLAY "CALL DISPLAY-FAKE".',
      'CALL "REAL-CALL".',
    ].join('\n'),
  );
  const seenSql: string[] = [];
  const result = makeSink();
  scanCobol(path, root, [], result.sink, (_owner, text) => seenSql.push(text));

  assert.ok(result.entities.has('ENTRY:ISLAND:ALT-ENTRY'));
  assert.ok(result.edges.some((edge) => edge.to === 'PROGRAM:REAL-CALL'));
  assert.equal(
    result.edges.some((edge) => edge.to === 'PROGRAM:DISPLAY-FAKE'),
    false,
  );
  assert.equal(
    result.edges.some((edge) => edge.to === 'PROGRAM:SQL-FAKE'),
    false,
  );
  assert.equal(
    result.edges.some((edge) => edge.to === 'PROGRAM:CICS-FAKE'),
    true,
  );
  assert.ok(result.edges.some((edge) => edge.to === 'UNKNOWN:CICS:PROGRAM:ISLAND:CICS-TARGET'));
  assert.equal(seenSql.length, 1);
  assert.match(seenSql[0] ?? '', /'END-EXEC'/);
});

test('resolves sequential overwrite, branch candidates, unknown writes, and continued fixed literals', () => {
  const { root, path } = fixture('factory-cobol-dataflow-');
  writeFileSync(
    path,
    [
      '@OPTIONS SRF(FREE)',
      'PROGRAM-ID. FLOW.',
      'PROCEDURE DIVISION.',
      'MOVE "OLD" TO TARGET.',
      'MOVE "NEW" TO TARGET.',
      'CALL TARGET.',
      'MOVE "FIRST" TO SAME. MOVE "SECOND" TO SAME. CALL SAME.',
      'IF FLAG = 1',
      '  MOVE "A" TO BRANCH-TARGET',
      'ELSE',
      '  MOVE "B" TO BRANCH-TARGET',
      'END-IF',
      'CALL BRANCH-TARGET.',
      'IF FLAG = 1',
      '  MOVE "ONLY" TO ONLY-TARGET',
      'END-IF',
      'CALL ONLY-TARGET.',
      'IF FLAG = 1',
      '  MOVE "SAME" TO SAME-TARGET',
      'ELSE',
      '  MOVE "SAME" TO SAME-TARGET',
      'END-IF',
      'CALL SAME-TARGET.',
      'ACCEPT UNKNOWN-TARGET.',
      'CALL UNKNOWN-TARGET.',
    ].join('\n'),
  );
  const result = makeSink();
  scanCobol(path, root, [], result.sink, () => undefined);

  const overwrite = result.edges.filter(
    (edge) => edge.from === 'PROGRAM:FLOW' && edge.op === 'CALL',
  );
  assert.ok(overwrite.some((edge) => edge.to === 'PROGRAM:NEW' && edge.status === 'resolved'));
  assert.ok(overwrite.some((edge) => edge.to === 'PROGRAM:SECOND' && edge.status === 'resolved'));
  assert.ok(overwrite.some((edge) => edge.to === 'PROGRAM:A' && edge.status === 'candidate'));
  assert.ok(overwrite.some((edge) => edge.to === 'PROGRAM:B' && edge.status === 'candidate'));
  assert.ok(overwrite.some((edge) => edge.to === 'PROGRAM:SAME' && edge.status === 'resolved'));
  assert.ok(overwrite.some((edge) => edge.to.includes('ONLY-TARGET') && edge.status === 'unknown'));
  assert.ok(overwrite.some((edge) => edge.status === 'unknown'));

  const fixedRoot = fixture('factory-cobol-fixed-');
  writeFileSync(
    fixedRoot.path,
    [
      '000100 IDENTIFICATION DIVISION.',
      '000200 PROGRAM-ID. FIXED.',
      '000300 PROCEDURE DIVISION.',
      '000400     CALL "FOO-',
      '000500-         BAR".',
    ].join('\n'),
  );
  const fixed = makeSink();
  scanCobol(fixedRoot.path, fixedRoot.root, [], fixed.sink, () => undefined);
  const continuation = fixed.edges.find((edge) => edge.to === 'PROGRAM:FOO-BAR');
  assert.ok(continuation);
  assert.equal(continuation.span.lineStart, 4);
  assert.equal(continuation.span.lineEnd, 5);
});

test('records COPY transforms and preserves search order', () => {
  const { root, path } = fixture('factory-cobol-copy-');
  mkdirSync(join(root, 'copies'));
  writeFileSync(
    path,
    [
      '@OPTIONS SRF(FREE)',
      'PROGRAM-ID. COPYTEST.',
      'COPY FIRST JOINING PRE AS PREFIX.',
      'COPY SECOND DISJOINING OLD JOINING NEW AS PREFIX.',
    ].join('\n'),
  );
  writeFileSync(join(root, 'copies', 'FIRST.cpy'), 'CALL TARGET-NAME.\n');
  writeFileSync(join(root, 'copies', 'SECOND.cpy'), 'CALL OLD-TARGET-NAME.\n');
  const result = makeSink();
  scanCobol(path, root, ['copies'], result.sink, () => undefined);

  assert.deepEqual(
    result.copies.map((copy) => copy.selected),
    ['copies/FIRST.cpy', 'copies/SECOND.cpy'],
  );
  assert.ok(
    result.edges.some((edge) => edge.to === 'UNKNOWN:CALL:PROGRAM:COPYTEST:PRE-TARGET-NAME'),
  );
  assert.ok(
    result.edges.some((edge) => edge.to === 'UNKNOWN:CALL:PROGRAM:COPYTEST:NEW-TARGET-NAME'),
  );
});

test('supports quoted and library-qualified COPY members without matching literals', () => {
  const { root, path } = fixture('factory-cobol-copy-library-');
  mkdirSync(join(root, 'copies', 'COMMON'), { recursive: true });
  writeFileSync(
    path,
    [
      '@OPTIONS SRF(FREE)',
      'PROGRAM-ID. COPYLIB.',
      'DISPLAY "COPY NOT_A_MEMBER.".',
      'COPY "MEMBER" OF "COMMON".',
    ].join('\n'),
  );
  writeFileSync(join(root, 'copies', 'COMMON', 'MEMBER.cpy'), 'CALL "FROM-LIB".\n');
  const result = makeSink();
  scanCobol(path, root, ['copies'], result.sink, () => undefined);

  assert.deepEqual(result.copies.map((copy) => copy.member), ['COMMON/MEMBER']);
  assert.ok(result.edges.some((edge) => edge.to === 'PROGRAM:FROM-LIB'));
  assert.equal(result.copies.some((copy) => copy.member.includes('NOT_A_MEMBER')), false);
});

test('bounds reaching-definition evidence for deeply nested conditional code', () => {
  const { root, path } = fixture('factory-cobol-deep-branches-');
  const source = ['@OPTIONS SRF(FREE)', 'PROGRAM-ID. DEEP.', 'PROCEDURE DIVISION.'];
  for (let index = 0; index < 300; index += 1) {
    source.push(`IF FLAG-${index}`);
    source.push(`  MOVE "TARGET-${index}" TO DYNAMIC-TARGET`);
  }
  for (let index = 0; index < 300; index += 1) source.push('END-IF');
  source.push('CALL DYNAMIC-TARGET.');
  writeFileSync(path, source.join('\n'));
  const result = makeSink();
  scanCobol(path, root, [], result.sink, () => undefined);
  const calls = result.edges.filter((edge) => edge.op === 'CALL');
  assert.ok(calls.some((edge) => edge.status === 'unknown' || edge.status === 'candidate'));
  assert.ok(calls.every((edge) => edge.span.lineEnd < source.length + 1));
});
