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
      reject(new Error(`not a url: ${options.url}`));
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
    const body = options.body === null || options.body === undefined ? null : String(options.body);
    if (body !== null) {
      if (!headers["content-type"] && !headers["Content-Type"]) headers["content-type"] = "application/x-www-form-urlencoded";
      headers["content-length"] = Buffer.byteLength(body);
    }
    const open = target.protocol === "https:" ? httpsRequest : httpRequest;
    const call = open(target, { method: options.method || "GET", headers, timeout: options.timeout || 60_000 }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const received = {};
        for (const [key, value] of Object.entries(response.headers)) {
          received[key] = Array.isArray(value) ? value.join(", ") : String(value);
        }
        resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString("utf8"), headers: received });
      });
    });
    call.on("timeout", () => call.destroy(new Error(`no answer within ${options.timeout || 60_000}ms`)));
    call.on("error", (error) => reject(new Error(error.message)));
    if (body !== null) call.write(body);
    call.end();
  });

const options = await read();
try {
  const result = await send(options);
  process.stdout.write(JSON.stringify({ ok: true, result }));
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, error: error.message }));
}
