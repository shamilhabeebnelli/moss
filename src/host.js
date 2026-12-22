import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { deflateRawSync, deflateSync, inflateRawSync, inflateSync } from "node:zlib";

export function fileHost(argv = []) {
  return {
    readFile: (path) => readFileSync(path, "utf8"),
    writeFile: (path, text) => writeFileSync(path, text),
    appendFile: (path, text) => appendFileSync(path, text),
    readBytes: (path) => new Uint8Array(readFileSync(path)),
    writeBytes: (path, data) => writeFileSync(path, data),
    appendBytes: (path, data) => appendFileSync(path, data),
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
