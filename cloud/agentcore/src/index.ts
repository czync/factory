import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { withCheckout } from './checkout.ts';
import { invocationSchema, workerModes, type Invocation } from './contract.ts';
// Git and scanner rules have synchronous CPU and filesystem paths. Keep /ping responsive.
function run(job: Invocation): Promise<unknown> {
  return withCheckout(
    job,
    (root) =>
      new Promise((resolveJob, reject) => {
        const worker = new Worker(new URL('./worker.ts', import.meta.url), {
          workerData: { job, root },
        });
        const deadline = setTimeout(
          () => {
            void worker.terminate();
          },
          job.workerMode === 'pr-reviewer' ? 90_000 : 600_000,
        );
        worker.once('message', resolveJob);
        worker.once('error', reject);
        worker.once('exit', () => {
          clearTimeout(deadline);
          reject(new Error('Worker exited before returning a result'));
        });
      }),
  );
}

export function createRuntime(execute = run) {
  const mode = workerModes.optional().parse(process.env.WORKER_MODE);
  const app = new Hono();
  let active = 0;
  app.get('/ping', (c) => c.json({ status: active ? 'HealthyBusy' : 'Healthy' }));
  app.post('/invocations', bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
    const raw: unknown = await c.req.json().catch(() => null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      return c.json({ error: 'Invalid job' }, 400);
    const parsed = invocationSchema.safeParse({ workerMode: mode, ...raw });
    if (!parsed.success || (mode && parsed.data.workerMode !== mode)) {
      return c.json({ error: 'Invalid job or worker mode' }, 400);
    }
    active++;
    try {
      return c.json(await execute(parsed.data));
    } catch (error) {
      // Subprocess errors may include clone credentials or proprietary source text.
      console.error(
        'Invocation failed',
        parsed.data.jobId,
        error instanceof Error ? error.name : 'Error',
      );
      return c.json({ error: 'Worker failed', jobId: parsed.data.jobId }, 502);
    } finally {
      active--;
    }
  });
  return app;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT');
  serve({ fetch: createRuntime().fetch, hostname: '0.0.0.0', port });
}
