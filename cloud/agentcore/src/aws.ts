import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Invocation } from './contract.ts';

const execute = promisify(execFile);

// CLI v2 supplies the AWS credential provider chain, SigV4 signing, and service models.
// Private files keep prompts and invocation payloads out of the process argument list.
async function awsRequest<T>(
  input: unknown,
  args: (dir: string) => string[],
  timeout: number,
  parse: (stdout: string, dir: string) => Promise<T>,
) {
  const dir = await mkdtemp(join(tmpdir(), 'factory-bedrock-'));
  try {
    await writeFile(join(dir, 'request.json'), JSON.stringify(input), { mode: 0o600 });
    const { stdout } = await execute(
      'aws',
      [...args(dir), '--output', 'json', '--no-cli-pager', '--cli-read-timeout', String(timeout)],
      { timeout: (timeout + 5) * 1000, maxBuffer: 8 * 1024 * 1024 },
    );
    return await parse(stdout, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function invokeAws(job: Invocation, sessionId: string): Promise<unknown> {
  const arn =
    job.workerMode === 'pr-reviewer'
      ? process.env.AGENTCORE_PR_RUNTIME_ARN
      : process.env.AGENTCORE_KB_RUNTIME_ARN;
  if (!arn) throw Error('Missing AgentCore runtime ARN for ' + job.workerMode);
  return awsRequest(
    job,
    (dir) => [
      'bedrock-agentcore',
      'invoke-agent-runtime',
      '--agent-runtime-arn',
      arn,
      '--runtime-session-id',
      sessionId,
      '--content-type',
      'application/json',
      '--accept',
      'application/json',
      '--payload',
      'fileb://' + join(dir, 'request.json'),
      join(dir, 'response.json'),
    ],
    900,
    async (_stdout, dir) => JSON.parse(await readFile(join(dir, 'response.json'), 'utf8')),
  );
}

const conversation = z.object({
  output: z.object({
    message: z.object({ content: z.array(z.object({ text: z.string() })).min(1) }),
  }),
});

export async function converse(prompt: string): Promise<string> {
  const modelId = process.env.BEDROCK_MODEL_ID;
  if (!modelId) throw Error('Missing BEDROCK_MODEL_ID');
  return awsRequest(
    {
      modelId,
      messages: [{ role: 'user', content: [{ text: prompt }] }],
      inferenceConfig: { temperature: 0, maxTokens: 4096 },
    },
    (dir) => [
      'bedrock-runtime',
      'converse',
      '--cli-input-json',
      'file://' + join(dir, 'request.json'),
    ],
    80,
    async (stdout) =>
      conversation
        .parse(JSON.parse(stdout))
        .output.message.content.map((p) => p.text)
        .join(''),
  );
}
