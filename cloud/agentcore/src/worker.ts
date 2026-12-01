import { parentPort, workerData } from 'node:worker_threads';
import type { Invocation } from './contract.ts';
import { buildKnowledge } from './workers/kbBuilder.ts';
import { reviewPr } from './workers/prReviewer.ts';

const { job, root }: { job: Invocation; root: string } = workerData;
const result =
  job.workerMode === 'pr-reviewer' ? await reviewPr(job, root) : await buildKnowledge(job, root);
parentPort!.postMessage(result);
