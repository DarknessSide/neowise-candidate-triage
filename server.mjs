import { isUtf8 } from "node:buffer";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const MODEL_TIMEOUT_MS = 300;
const ALLOWED_TOPICS = new Set(["delivery", "pricing", "other"]);
const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function parseRequestText(raw) {
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  return typeof body?.text === "string" ? body.text.trim() : null;
}

async function triage(text) {
  let result;
  try {
    const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
    const raw = await classify(text, { signal });
    result = JSON.parse(raw);
  } catch {
    return MANUAL_REVIEW;
  }

  const { topic, draft } = result ?? {};
  if (!ALLOWED_TOPICS.has(topic) || typeof draft !== "string" || !draft.trim()) {
    return MANUAL_REVIEW;
  }

  return { status: "ready", topic, draft };
}

async function handleTriage(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const text = isUtf8(body) ? parseRequestText(body.toString("utf8")) : null;
  if (!text) {
    return json(response, 400, { status: "invalid_input" });
  }

  return json(response, 200, await triage(text));
}

export const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    await handleTriage(request, response);
  } catch {
    json(response, 500, { status: "server_error" });
  }
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
