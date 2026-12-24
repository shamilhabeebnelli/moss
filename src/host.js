import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { deflateRawSync, deflateSync, inflateRawSync, inflateSync } from "node:zlib";

export function fileHost(argv = []) {
  return {
    readFile: (path) => readFileSync(path, "utf8"),
    writeFile: (path, text) => writeFileSync(path, text),
    appendFile: (path, text) => appendFileSync(path, text),
    readBytes: (path) => new Uint8Array(readFileSync(path)),
    writeBytes: (path, data) => writeFileSync(path, data),
    appendBytes: (path, data) => appendFileSync(path, data),
    listDir: (path) => readdirSync(path).sort(),
    makeDir: (path) => {
      mkdirSync(path, { recursive: true });
    },
    removeFile: (path) => {
      rmSync(path, { force: true });
    },
    renameFile: (from, to) => {
      renameSync(from, to);
    },
    fileSize: (path) => statSync(path).size,
    runProgram: (args, timeoutMs) => {
      const answer = spawnSync(args[0], args.slice(1), {
        timeout: timeoutMs,
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (answer.error && answer.error.code === "ENOENT") throw new Error(`there is no program at ${args[0]}`);
      const timedOut = answer.error !== undefined && answer.error.code === "ETIMEDOUT";
      return {
        status: timedOut || answer.status === null ? -1 : answer.status,
        timedOut,
        stdout: new Uint8Array(answer.stdout || []),
        stderr: new Uint8Array(answer.stderr || []),
      };
    },
    inflate: (data) => {
      try {
        return new Uint8Array(inflateSync(data));
      } catch {
        return new Uint8Array(inflateRawSync(data));
      }
    },
    deflate: (data) => new Uint8Array(deflateSync(data)),
    deflateRaw: (data) => new Uint8Array(deflateRawSync(data)),
    argv,
  };
}
