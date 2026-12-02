import { basename, dirname, relative, resolve } from 'node:path';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import type { Sink, Span } from './contract.ts';

interface SourceFile {
  path: string;
  displayPath: string;
  text: string;
  lines: string[];
  starts: number[];
}

interface JobRecord {
  id: string;
  name: string;
  file: SourceFile;
  line: number;
  command?: string;
  commandColumn?: number;
  commandLine?: number;
  conditions: string[];
}

function sourceFile(path: string, root?: string): SourceFile {
  const text = readFileSync(path, 'utf8');
  const lines = text.split(/\r?\n/);
  const starts = [0];
  for (let index = 0; index < text.length; index += 1)
    if (text[index] === '\n') starts.push(index + 1);
  return {
    path,
    displayPath: root ? relative(root, path).replaceAll('\\', '/') : path,
    text,
    lines,
    starts,
  };
}

function spanFor(file: SourceFile, line: number, column = 0, endColumn?: number): Span {
  const lineText = file.lines[line - 1] ?? '';
  const start = (file.starts[line - 1] ?? 0) + Math.max(0, column);
  const end = (file.starts[line - 1] ?? 0) + (endColumn ?? lineText.length);
  return {
    filePath: file.displayPath,
    lineStart: line,
    lineEnd: line,
    byteStart: Buffer.byteLength(file.text.slice(0, start), 'utf8'),
    byteEnd: Buffer.byteLength(file.text.slice(0, end), 'utf8'),
    copyChain: [],
    reasons: [],
  };
}

function normalizedName(value: string): string {
  return value
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/[^A-Za-z0-9_$#.-]+/g, '_')
    .toUpperCase();
}

function schedulerId(name: string): string {
  return `SCHEDULER:${normalizedName(name)}`;
}

function shellId(path: string, root: string): string {
  const rel = relative(root, path).replaceAll('\\', '/');
  return `SHELL:${normalizedName(rel || basename(path))}`;
}

function jclId(path: string, root: string): string {
  const rel = relative(root, path).replaceAll('\\', '/');
  return `JCL:${normalizedName(rel || basename(path))}`;
}

function listFiles(files: string[]): string[] {
  const result: string[] = [];
  const visit = (path: string): void => {
    let info;
    try {
      info = statSync(path);
    } catch {
      return;
    }
    if (info.isDirectory()) {
      for (const entry of readdirSync(path)) visit(resolve(path, entry));
    } else if (info.isFile()) result.push(path);
  };
  for (const file of files) visit(resolve(file));
  return result;
}

function unquote(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, '');
}

function executableToken(command: string, env: Map<string, string>) {
  const words = (command.trim().match(/(?:[^\s'"]+|"[^"]*"|'[^']*')+/g) ?? []).map(unquote);
  while (
    words.length &&
    (['exec', 'env', 'command', 'sh', 'bash', 'ksh', '/bin/sh', '/bin/ksh', '/bin/bash'].includes(
      words[0]!,
    ) ||
      /^\w+=/.test(words[0]!))
  )
    words.shift();
  const token = words[0];
  return token?.replace(
    /\$\{(\w+)\}|\$(\w+)/g,
    (original, braced: string, plain: string) => env.get(braced ?? plain) ?? original,
  );
}

function commandFromJil(value: string): string {
  return unquote(value.replace(/\s+#.*$/, '').trim());
}

function isCronField(value: string, index: number): boolean {
  if (!value) return false;
  if (/^[*?](?:\/\d+)?$/.test(value)) return true;
  if (/^[0-9]+(?:[-/,][0-9A-Za-z]+)*(?:\/\d+)?$/.test(value)) return true;
  if (index === 3 && /^[A-Za-z]{3}(?:-[A-Za-z]{3})?$/.test(value)) return true;
  if (index === 4 && /^[A-Za-z]{3}(?:-[A-Za-z]{3})?$/.test(value)) return true;
  return false;
}

export function scanSchedules(
  files: string[],
  root: string,
  sink: Sink,
  programIds?: Set<string>,
): void {
  const sourcePaths = listFiles(files);
  const available = new Set(sourcePaths);
  const programs =
    programIds ?? new Set([...sink.entities.keys()].filter((id) => id.startsWith('PROGRAM:')));
  function scanShell(
    command: string,
    source: SourceFile,
    line: number,
    column: number,
    owner: string,
    env = new Map<string, string>(),
    active = new Set<string>(),
  ) {
    const token = executableToken(command, env);
    if (!token) return;
    const span = spanFor(source, line, Math.max(0, column));
    const path = resolve(dirname(source.path), token);
    const isWrapper = /\.(?:sh|ksh|bash)$/i.test(token);
    if (isWrapper) {
      const shell = shellId(path, root);
      sink.entity(shell, 'scheduler', basename(path));
      sink.edge(owner, shell, 'CALL', span, command);
      if (active.has(path)) return;
      if (!available.has(path)) {
        sink.diag(shell, 'Wrapper missing from schedule inputs', span, 'WRAPPER_UNRESOLVED');
        return;
      }
      const script = sourceFile(path, root);
      const localEnv = new Map(env);
      const ancestors = new Set([...active, path]);
      script.lines.forEach((raw, index) => {
        const content = raw.replace(/\s+#.*$/, '').trim();
        if (!content || content.startsWith('#')) return;
        const assignment = /^(?:export\s+)?(\w+)=("[^"]*"|'[^']*'|[^\s;]+)$/.exec(content);
        if (assignment?.[1] && assignment[2]) {
          localEnv.set(assignment[1], unquote(assignment[2]));
          return;
        }
        for (const part of content.split(/\s*(?:&&|\|\||;)\s*/))
          scanShell(part, script, index + 1, 0, shell, localEnv, ancestors);
      });
      return;
    }
    const name = normalizedName(basename(token)),
      program = 'PROGRAM:' + name;
    if (!programs.has(program)) return;
    const executable = 'EXECUTABLE:' + name;
    sink.entity(executable, 'program', basename(token));
    sink.edge(owner, executable, 'CALL', span, command);
    sink.edge(
      executable,
      program,
      'CALL',
      span,
      'Executable basename matches compiled PROGRAM-ID ' + name,
    );
  }
  function scanJcl(source: SourceFile): void {
    let owner: string | undefined;
    const defaultOwner = jclId(source.path, root);
    source.lines.forEach((raw, index) => {
      const lineNumber = index + 1;
      if (/^\s*\/\/\*/.test(raw)) return;
      const job = /^\s*\/\/([A-Z0-9_$#@.-]+)\s+JOB\b/i.exec(raw);
      if (job?.[1]) {
        owner = schedulerId(`JCL_${job[1]}`);
        sink.entity(owner, 'scheduler', job[1]);
      }
      if (!owner) {
        owner = defaultOwner;
        sink.entity(owner, 'scheduler', basename(source.path));
      }
      const span = spanFor(source, lineNumber);
      const include = /^\s*\/\/\s+INCLUDE\s+MEMBER\s*=\s*([A-Z0-9_$#@.-]+)/i.exec(raw);
      if (include?.[1]) {
        const member = normalizedName(include[1]);
        const target = `JCL:${member}`;
        sink.entity(target, 'scheduler', member);
        sink.edge(owner, target, 'INCLUDE', span, `JCL INCLUDE MEMBER=${member}`, {
          status: 'resolved',
        });
      }
      const exec = /^\s*\/\/(?:[^\s]+\s+)?EXEC\s+(.+)$/i.exec(raw);
      if (!exec?.[1]) return;
      const programMatch = /\bPGM\s*=\s*([A-Z0-9_$#@.-]+)/i.exec(exec[1]);
      if (!programMatch?.[1]) return;
      const name = normalizedName(programMatch[1]);
      const executable = `EXECUTABLE:${name}`;
      const program = `PROGRAM:${name}`;
      sink.entity(executable, 'program', name);
      sink.entity(program, 'program', name);
      sink.edge(owner, executable, 'CALL', span, `EXEC PGM=${name}`);
      if (programs.has(program)) {
        sink.edge(executable, program, 'CALL', span, 'JCL PGM matches compiled PROGRAM-ID', {
          status: 'resolved',
        });
      } else {
        sink.edge(executable, program, 'CALL', span, 'JCL PGM has no matching PROGRAM-ID', {
          status: 'candidate',
        });
        sink.diag(
          executable,
          `JCL PGM=${name} was not found among scanned PROGRAM-ID values`,
          span,
          'JCL_PROGRAM_UNRESOLVED',
        );
      }
    });
  }
  const jobs = new Map<string, JobRecord>();
  const pendingConditions: Array<{ job: JobRecord; target: string; span: Span }> = [];
  for (const path of sourcePaths) {
    let source: SourceFile;
    try {
      source = sourceFile(path, root);
    } catch {
      continue;
    }
    if (
      /\.jcl$/i.test(path) ||
      source.lines.some((line) => /^\s*\/\/[^/\s]+\s+(?:JOB|EXEC)\b/i.test(line))
    ) {
      scanJcl(source);
      continue;
    }
    const isJil = /\.(?:jil|autosys)$/i.test(path) || /\binsert_job\s*:/i.test(source.text);
    if (isJil) {
      let current: JobRecord | null = null;
      source.lines.forEach((line, index) => {
        const lineNumber = index + 1;
        const inserted = /^\s*insert_job\s*:\s*([^\s#]+)/i.exec(line);
        if (inserted) {
          const name = normalizedName(inserted[1] ?? `JOB_${lineNumber}`);
          const id = schedulerId(name);
          current = { id, name, file: source, line: lineNumber, conditions: [] };
          jobs.set(id, current);
          sink.entity(id, 'scheduler', name);
          return;
        }
        if (!current) return;
        const command = /^\s*command\s*:\s*(.+?)\s*$/i.exec(line);
        if (command) {
          current.command = commandFromJil(command[1] ?? '');
          current.commandColumn = Math.max(0, line.indexOf(command[1] ?? ''));
          current.commandLine = lineNumber;
          return;
        }
        const condition = /^\s*condition\s*:\s*(.+?)\s*$/i.exec(line);
        if (condition) {
          for (const match of (condition[1] ?? '').matchAll(/(?:s|f|d|n|e)\s*\(\s*([^)]*)\)/gi)) {
            const target = normalizedName(match[1] ?? '');
            if (target) {
              current.conditions.push(target);
              pendingConditions.push({ job: current, target, span: spanFor(source, lineNumber) });
            }
          }
        }
      });
      continue;
    }
    source.lines.forEach((line, index) => {
      const content = line.trim();
      if (
        !content ||
        content.startsWith('#') ||
        content.startsWith('//') ||
        /^\s*[A-Z_]+=/.test(line)
      )
        return;
      const fields = content.split(/\s+/);
      if (
        fields.length < 6 ||
        fields.slice(0, 5).some((field, fieldIndex) => !isCronField(field, fieldIndex))
      )
        return;
      const command = fields.slice(5).join(' ');
      const name =
        normalizedName(command.split(/\s+/)[0] ?? `CRON_${index + 1}`) || `CRON_${index + 1}`;
      const id = schedulerId(`CRON_${name}_${index + 1}`);
      sink.entity(id, 'scheduler', name);
      scanShell(command, source, index + 1, line.indexOf(command), id);
    });
  }
  for (const { job, target, span } of pendingConditions) {
    const targetId = schedulerId(target);
    sink.entity(targetId, 'scheduler', target);
    sink.edge(job.id, targetId, 'CALL', span, `condition ${target}`, { condition: target });
  }
  for (const job of jobs.values()) {
    if (!job.command) continue;
    scanShell(job.command, job.file, job.commandLine ?? job.line, job.commandColumn ?? 0, job.id);
  }
}
