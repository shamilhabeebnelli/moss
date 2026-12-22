import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { defaultTimeout, helperGrace, describeError } from "./http-errors.js";

const helper = fileURLToPath(new URL("./http-call.js", import.meta.url));

export function requestSync(options) {
  const timeout = options.timeout ?? defaultTimeout;
  const deadline = timeout + helperGrace;
  const child = spawnSync(process.execPath, [helper], {
    input: JSON.stringify({ ...options, timeout }),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: deadline,
    killSignal: "SIGKILL",
  });
  if (child.error?.code === "ETIMEDOUT") throw new Error(`HTTP helper killed after ${deadline} ms (ETIMEDOUT)`);
  if (child.error) throw new Error(`HTTP helper launch failed: ${describeError(child.error)}`);
  if (child.signal) throw new Error(`HTTP helper killed by ${child.signal}`);
  if (child.status !== 0) throw new Error(`HTTP helper exited with status ${child.status}`);
  const text = (child.stdout || "").trim();
  if (!text) throw new Error("HTTP helper exited without a response");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("the http helper answered with something that is not json");
  }
  if (parsed?.ok !== true) {
    if (typeof parsed?.error === "string" && parsed.error.trim()) throw new Error(parsed.error);
    throw new Error("HTTP helper returned a failure without diagnostics");
  }
  if (options.binary) {
    const { status, headers, body } = parsed.result;
    return { status, headers, bytes: new Uint8Array(Buffer.from(body || "", "base64")) };
  }
  return parsed.result;
}
