import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { server } from "./server.mjs";

let url;

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = `http://127.0.0.1:${server.address().port}/api/triage`;
});

after(() => server.close());

async function post(body, expectedStatus) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  assert.equal(response.status, expectedStatus);
  return response.json();
}

for (const [text, topic] of [
  ["Когда доставка?", "delivery"],
  ["Какая цена?", "pricing"],
  ["Здравствуйте!", "other"],
]) {
  test(`Для темы ${topic} возвращается непустой черновик`, async () => {
    const data = await post(JSON.stringify({ text }), 200);
    assert.equal(data.status, "ready");
    assert.equal(data.topic, topic);
    assert.ok(data.draft.trim());
  });
}

async function assertManualReview(text) {
  const data = await post(JSON.stringify({ text }), 200);
  assert.deepEqual(data, { status: "manual_review", topic: null, draft: null });
}

// На весь HTTP-запрос даём запас, а лимит модели проверяем точно.
test("[timeout] — отмена через 300 мс и ручной разбор", { timeout: 500 }, async (t) => {
  const timer = t.mock.method(AbortSignal, "timeout");
  await assertManualReview("[timeout]");

  assert.equal(timer.mock.callCount(), 1);
  const [call] = timer.mock.calls;
  assert.deepEqual(call.arguments, [300]);
  assert.equal(call.result.aborted, true);
});

for (const text of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`${text} — ручной разбор без темы и черновика`, { timeout: 1000 }, () => assertManualReview(text));
}

test("Повреждённый UTF-8 внутри text возвращает HTTP 400", async () => {
  const body = Buffer.concat([Buffer.from('{"text":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  assert.deepEqual(await post(body, 400), { status: "invalid_input" });
});

for (const body of ["", "{", "null", "{}", '{"text":42}', '{"text":""}', '{"text":"   "}']) {
  test(`Некорректный запрос ${JSON.stringify(body)} возвращает HTTP 400`, async () => {
    assert.deepEqual(await post(body, 400), { status: "invalid_input" });
  });
}
