import { parentPort, workerData } from "node:worker_threads";
import { loadModules } from "./modules.js";
import { compileModules } from "./compiler.js";
import { run, callFunction } from "./vm.js";
import { requestSync } from "./http.js";
import { fileHost } from "./host.js";

const handlers = new Map();
const output = [];

const send = (value) => parentPort.postMessage(value);

try {
  const bytecode = compileModules(loadModules(workerData.file));
  run(bytecode, {
    output,
    ...fileHost([]),
    host: { onServe: (port, handler) => handlers.set(port, handler) },
    maxSteps: 200_000_000,
  });
} catch (error) {
  send({ ready: false, error: error.message });
  throw error;
}

const first = handlers.values().next().value;
send({ ready: true, ports: [...handlers.keys()] });

parentPort.on("message", (job) => {
  const handler = handlers.get(job.port) || first;
  if (!handler) {
    send({ id: job.id, error: "this worker has no handler" });
    return;
  }
  try {
    const reply = callFunction(handler, [job.message], { output, ...fileHost([]), http: requestSync, env: (name) => process.env[name], host: { onServe() {} }, maxSteps: 20_000_000 });
    const read = (key, fallback) => (reply instanceof Map && reply.has(key) ? reply.get(key) : fallback);
    send({
      id: job.id,
      reply: {
        status: Number(read("status", 200)),
        body: String(read("body", "")),
        type: String(read("type", "text/html; charset=utf-8")),
        location: reply instanceof Map && reply.has("location") ? String(reply.get("location")) : null,
      },
    });
  } catch (error) {
    send({ id: job.id, error: error.message });
  }
});
