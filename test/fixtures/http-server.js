import { createServer } from "node:http";

const port = Number(process.argv[2] || 8251);

const server = createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    if (request.url === "/hello") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("hello from the fixture");
      return;
    }
    if (request.url === "/json") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, n: 7 }));
      return;
    }
    if (request.url === "/echo") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end(`you sent ${body}`);
      return;
    }
    if (request.url === "/missing") {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("nothing here");
      return;
    }
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("root");
  });
});

server.listen(port, () => console.log(`fixture on ${port}`));
