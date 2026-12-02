import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createSqlScanner } from '../sql.ts';
import { scanSchedules } from '../schedule.ts';
import type { Diagnostic, Entity, Sink, Span } from '../contract.ts';

type CapturedEdge = {
  from: string;
  to: string;
  op: string;
  span: Span;
  detail: string;
  options?: {
    condition?: string;
    status?: 'resolved' | 'candidate' | 'unknown' | 'unverifiable';
    assignments?: Span[];
  };
};

const temp = mkdtempSync(join(tmpdir(), 'factory-sql-'));
after(() => rmSync(temp, { recursive: true, force: true }));

function makeSink() {
  const entities = new Map<string, Entity>();
  const edges: CapturedEdge[] = [];
  const diagnostics: Diagnostic[] = [];
  const sink: Sink = {
    appId: 'APP-TEST',
    entities,
    entity(id, kind, label = id) {
      if (!entities.has(id)) entities.set(id, { id, kind, label, wave: 'W?', subtitle: '' });
      return id;
    },
    edge(from, to, op, span, detail, options) {
      edges.push({ from, to, op, span, detail, options });
    },
    diag(object, message, span, code = 'PARSE_FALLBACK') {
      diagnostics.push({ object, message, span, code });
    },
    copy() {},
  };
  return { sink, entities, edges, diagnostics };
}

test('DDL ignores comments and strings, accepts lowercase AS and BEGIN/END, and locates dynamic SQL', () => {
  const file = join(temp, 'catalog.sql');
  writeFileSync(
    file,
    `-- CREATE VIEW FAKE AS SELECT * FROM COMMENTED\nCREATE PROCEDURE dbo.p as\nbegin\n  -- SELECT * FROM COMMENTED\n  SELECT 'a--b', 'CREATE VIEW fake2 AS SELECT * FROM fake3' FROM dbo.t AS t;\n  EXEC (@sql);\nend;\n`,
  );
  const captured = makeSink();
  createSqlScanner([file], temp, captured.sink).scanDdl();

  assert.ok(captured.entities.has('PROCEDURE:DBO.P'));
  assert.ok(captured.entities.has('TABLE:DBO.T'));
  assert.ok(!captured.entities.has('VIEW:FAKE'));
  assert.ok(!captured.entities.has('TABLE:COMMENTED'));
  assert.ok(!captured.entities.has('VIEW:FAKE2'));
  const dynamic = captured.diagnostics.find((entry) => entry.code === 'PARSE_FALLBACK');
  assert.ok(dynamic);
  assert.match(
    readFileSync(file).subarray(dynamic.span.byteStart, dynamic.span.byteEnd).toString(),
    /EXEC \(@sql\)/,
  );
  assert.equal(dynamic.span.lineStart, 6);
});

test('ESQL protects host variables, SQL comments, aliases, and dynamic SQL', () => {
  const captured = makeSink();
  const scanner = createSqlScanner([], temp, captured.sink);
  const source = `EXEC SQL\n  -- FROM COMMENTED\n  SELECT 'a--b' FROM :HOST-VAR JOIN dbo.real AS r\nEND-EXEC`;
  const span: Span = {
    filePath: 'pay.cob',
    lineStart: 10,
    lineEnd: 13,
    byteStart: 100,
    byteEnd: 190,
    copyChain: [],
    reasons: [],
  };
  scanner.esql('PROGRAM:PAY', source, span);
  scanner.esql(
    'PROGRAM:PAY',
    'EXEC SQL INSERT INTO dbo.out AS o SELECT * FROM dbo.src AS s END-EXEC',
    span,
  );
  scanner.esql('PROGRAM:PAY', 'EXEC SQL UPDATE dbo.out AS o SET value = 1 END-EXEC', span);
  scanner.esql('PROGRAM:PAY', 'EXEC SQL DELETE FROM dbo.out AS o END-EXEC', span);
  scanner.esql('PROGRAM:PAY', 'EXEC SQL EXEC (@sql) END-EXEC', span);

  assert.ok(captured.edges.some((edge) => edge.to === 'TABLE:DBO.REAL' && edge.op === 'READ'));
  assert.ok(captured.edges.some((edge) => edge.to === 'TABLE:DBO.OUT' && edge.op === 'WRITE'));
  assert.ok(captured.edges.some((edge) => edge.to === 'TABLE:DBO.SRC' && edge.op === 'READ'));
  assert.ok(!captured.entities.has('TABLE:HOST-VAR'));
  assert.ok(!captured.entities.has('TABLE:JOIN'));
  assert.equal(captured.diagnostics.filter((entry) => entry.code === 'PARSE_FALLBACK').length, 1);
});

test('JIL command evidence points to the command declaration', () => {
  const schedule = join(temp, 'jobs.jil');
  const wrapper = join(temp, 'run.sh');
  writeFileSync(schedule, 'insert_job: PAY job_type: c\ncommand: ./run.sh --profile PAY\n');
  writeFileSync(wrapper, '#!/bin/sh\nexec PAY --profile PAY\n');
  const captured = makeSink();
  captured.sink.entity('PROGRAM:PAY', 'program', 'PAY');
  scanSchedules([temp], temp, captured.sink);
  const edge = captured.edges.find(
    (entry) => entry.from === 'SCHEDULER:PAY' && entry.to === 'SHELL:RUN.SH',
  );
  assert.ok(edge);
  assert.equal(edge.span.filePath, 'jobs.jil');
  assert.equal(edge.span.lineStart, 2);
});

test('JCL EXEC PGM entries reach compiled programs and retain unresolved evidence', () => {
  const jcl = join(temp, 'nightly.jcl');
  writeFileSync(
    jcl,
    [
      '//NIGHTLY JOB (ACCT),CLASS=A',
      '//STEP01 EXEC PGM=PAY',
      '//STEP02 EXEC PGM=MISSING',
      '//         INCLUDE MEMBER=COMMON',
      '//* comment with EXEC PGM=FAKE',
    ].join('\n'),
  );
  const captured = makeSink();
  captured.sink.entity('PROGRAM:PAY', 'program', 'PAY');
  scanSchedules([jcl], temp, captured.sink);

  assert.ok(captured.edges.some((entry) => entry.from === 'SCHEDULER:JCL_NIGHTLY'));
  const pay = captured.edges.find(
    (entry) => entry.from === 'EXECUTABLE:PAY' && entry.to === 'PROGRAM:PAY',
  );
  assert.equal(pay?.options?.status, 'resolved');
  const missing = captured.edges.find(
    (entry) => entry.from === 'EXECUTABLE:MISSING' && entry.to === 'PROGRAM:MISSING',
  );
  assert.equal(missing?.options?.status, 'candidate');
  assert.ok(captured.diagnostics.some((entry) => entry.code === 'JCL_PROGRAM_UNRESOLVED'));
  assert.ok(captured.edges.some((entry) => entry.to === 'JCL:COMMON' && entry.op === 'INCLUDE'));
  assert.equal(captured.entities.has('PROGRAM:FAKE'), false);
});
