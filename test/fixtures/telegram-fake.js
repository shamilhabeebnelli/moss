import { createServer } from "node:http";
import { writeFileSync, appendFileSync } from "node:fs";

const port = Number(process.argv[2] || 8261);
const log = process.argv[3] || "/tmp/telegram-sent.txt";
writeFileSync(log, "");

let served = 0;

const server = createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    const url = request.url || "";
    if (url.endsWith("/getUpdates")) {
      served += 1;
      const updates = served === 1
        ? [
            { update_id: 11, message: { message_id: 1, date: 100, chat: { id: 555, type: "private" }, text: "/echo hello there" } },
            { update_id: 12, message: { message_id: 2, date: 101, chat: { id: 555, type: "private" }, text: "/nope" } },
          ]
        : [];
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, result: updates }));
      return;
    }
    if (url.endsWith("/sendMessage")) {
      appendFileSync(log, `${body}\n`);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, result: { message_id: 99, date: 102 } }));
      return;
    }
    if (url.endsWith("/badMethod")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: false, description: "Bad Request: chat not found" }));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: false, description: "not found" }));
  });
});

server.listen(port, () => console.log(`telegram fake on ${port}`));
