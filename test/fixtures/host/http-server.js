import { createServer } from "node:http";

const server = createServer((request, response) => {
  if (request.url === "/hello") {
    response.writeHead(200, { "content-type": "text/plain", "x-moss": "yes" });
    response.end("hello from the server");
    return;
  }
  if (request.url === "/chunked") {
    response.writeHead(200, { "content-type": "text/plain" });
    response.write("chunk one ");
    response.write("chunk two");
    response.end();
    return;
  }
  if (request.url === "/echo") {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end(`${request.method} ${request.headers["content-type"]} ${body}`);
    });
    return;
  }
  if (request.url === "/bytes") {
    response.writeHead(200, { "content-type": "application/octet-stream" });
    response.end(Buffer.from([0, 1, 2, 250, 251, 255]));
    return;
  }
  response.writeHead(404, { "content-type": "text/plain" });
  response.end("not here");
});

server.listen(0, "127.0.0.1", () => {
  process.stdout.write(`PORT ${server.address().port}\n`);
});
