import { createServer } from "node:http";

const server = createServer((request, response) => {
  if (request.url === "/fixed") {
    response.writeHead(200, { "content-type": "application/octet-stream" });
    response.end(Buffer.from([0, 255, 128, 13, 10]));
    return;
  }
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    response.writeHead(200, { "content-type": "application/octet-stream" });
    response.end(Buffer.concat(chunks));
  });
});

server.listen(0, "127.0.0.1", () => {
  console.log(`echo on ${server.address().port}`);
});
