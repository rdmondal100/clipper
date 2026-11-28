import { utilityProcess } from "electron";
import type { ToWorker } from "./protocol";
import type { WorkerHandle } from "./queue";

// SPEC-120 R7: a fresh utilityProcess per job; messages wait until the process has spawned
function spawnWorker(path: string): WorkerHandle {
  const child = utilityProcess.fork(path, [], { serviceName: "Clipper job worker", stdio: "inherit" });
  let spawned = false;
  const pending: ToWorker[] = [];
  child.once("spawn", () => {
    spawned = true;
    for (const message of pending.splice(0)) child.postMessage(message);
  });
  return {
    send: (message) => {
      if (spawned) child.postMessage(message);
      else pending.push(message);
    },
    kill: () => {
      child.kill();
    },
    onMessage: (listener) => {
      child.on("message", listener);
    },
    onExit: (listener) => {
      child.on("exit", listener);
    },
  };
}

export { spawnWorker };
