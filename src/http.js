import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("./http-call.js", import.meta.url));

export function requestSync(options) {
  const child = spawnSync(process.execPath, [helper], {
    input: JSON.stringify(options),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: (options.timeout || 30_000) + 10_000,
  });
  if (child.error) throw new Error(child.error.message);
  const text = (child.stdout || "").trim();
  if (!text) throw new Error((child.stderr || "the http helper said nothing").trim());
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("the http helper answered with something that is not json");
  }
  if (!parsed.ok) throw new Error(parsed.error || "the request failed");
  return parsed.result;
}
