import { defaultTimeout, describeError } from "./http-errors.js";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";

const read = async () => {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
};

const send = (options) =>
  new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(options.url);
    } catch {
      reject(Object.assign(new Error("invalid HTTP URL"), { code: "ERR_INVALID_URL" }));
      return;
    }
    if (target.protocol !== "https:" && target.protocol !== "http:") {
      reject(new Error(`http cannot speak ${target.protocol}`));
      return;
    }
    const headers = {};
    if (options.headers && typeof options.headers === "object") {
      for (const [key, value] of Object.entries(options.headers)) headers[String(key)] = String(value);
    }
    const body = options.bodyBytes !== null && options.bodyBytes !== undefined
      ? Buffer.from(String(options.bodyBytes), "base64")
      : options.body === null || options.body === undefined ? null : String(options.body);
    if (body !== null) {
      if (!headers["content-type"] && !headers["Content-Type"]) headers["content-type"] = "application/x-www-form-urlencoded";
      headers["content-length"] = Buffer.byteLength(body);
    }
    const open = target.protocol === "https:" ? httpsRequest : httpRequest;
    const timeout = options.timeout ?? defaultTimeout;
    const finish = (fn, value) => {
      clearTimeout(timer);
      fn(value);
    };
    const call = open(target, { method: options.method || "GET", headers }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("error", (error) => finish(reject, error));
      response.on("end", () => {
        const received = {};
        for (const [key, value] of Object.entries(response.headers)) {
          received[key] = Array.isArray(value) ? value.join(", ") : String(value);
        }
        const raw = Buffer.concat(chunks);
        const body = options.binary ? raw.toString("base64") : raw.toString("utf8");
        finish(resolve, { status: response.statusCode, body, headers: received });
      });
    });
    const timer = setTimeout(() => {
      call.destroy(Object.assign(new Error(`HTTP request exceeded ${timeout} ms`), { code: "ETIMEDOUT" }));
    }, timeout);
    call.on("error", (error) => finish(reject, error));
    if (body !== null) call.write(body);
    call.end();
  });

try {
  const result = await send(await read());
  process.stdout.write(JSON.stringify({ ok: true, result }));
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, error: describeError(error) }));
}
