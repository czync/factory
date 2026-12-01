#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { constants as osConstants } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const entry = resolve(__dirname, '../src/index.ts');

// Preserve caller's process.cwd() so verify, from-har, --out, and --local-dir resolve accurately.
const result = spawnSync(process.execPath, [entry, ...process.argv.slice(2)], {
  stdio: 'inherit',
});

if (result.error) {
  console.error(`[factory] Failed to launch CLI process: ${result.error.message}`);
  process.exit(1);
}

if (result.signal) {
  const sigNum = osConstants.signals[result.signal] ?? 1;
  process.exit(128 + sigNum);
}

process.exit(result.status ?? 1);
