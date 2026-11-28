// utilityProcess entry (SPEC-120 R15): only glue. runJob.ts does the work; this reads main's
// messages, starts one job, cancels it on request and exits once the result is posted.
import { FromWorkerSchema, ToWorkerSchema } from "./protocol";
import type { FromWorker } from "./protocol";
import { runJob } from "./runJob";

const port = process.parentPort;
const controller = new AbortController();
const EXIT_DELAY_MS = 200; // lets the last message reach main before the process goes
let started = false;

function post(message: FromWorker) {
  port.postMessage(FromWorkerSchema.parse(message));
}

port.on("message", (event) => {
  const parsed = ToWorkerSchema.safeParse(event.data);
  if (!parsed.success) {
    post({ type: "result", result: { ok: false, workerError: true, message: "The worker got a message it doesn't understand." } });
    setTimeout(() => process.exit(1), EXIT_DELAY_MS);
    return;
  }
  const message = parsed.data;
  if (message.type === "cancel") {
    controller.abort();
    return;
  }
  if (started) return; // one job per worker (R7)
  started = true;
  void runJob(message, { post, signal: controller.signal }).finally(() => setTimeout(() => process.exit(0), EXIT_DELAY_MS));
});
