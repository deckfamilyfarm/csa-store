import assert from "node:assert/strict";
import { test } from "node:test";
import { requestSubscribeNewsletter } from "./subscribeNewsletter.js";

const env = {
  BREVO_API_KEY: "test-key",
  BREVO_NEWSLETTER_LIST_ID: "109",
  BREVO_NEWSLETTER_DOI_TEMPLATE_ID: "7"
};
const email = "signup+test@example.com";
const list = { id: 109, name: "Full Farm Confirmed Subscribers" };

function mockBrevo(responses) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    assert.ok(responses.length, "Unexpected Brevo request");
    return responses.shift();
  };
  return { calls, fetchImpl };
}

test("requests double opt-in for a new address using only the email and signup settings", async () => {
  const { calls, fetchImpl } = mockBrevo([
    Response.json(list),
    new Response(null, { status: 404 }),
    new Response(null, { status: 201 })
  ]);
  assert.equal(await requestSubscribeNewsletter(email, { env, fetchImpl }), "confirmation_requested");
  assert.deepEqual(calls.map(({ url }) => url), [
    "https://api.brevo.com/v3/contacts/lists/109",
    "https://api.brevo.com/v3/contacts/signup%2Btest%40example.com?identifierType=email_id",
    "https://api.brevo.com/v3/contacts/doubleOptinConfirmation"
  ]);
  assert.equal(calls[2].options.method, "POST");
  assert.equal(calls[2].options.headers["api-key"], "test-key");
  assert.deepEqual(JSON.parse(calls[2].options.body), {
    email,
    includeListIds: [109],
    templateId: 7,
    redirectionUrl: "https://subscribe.deckfamilyfarm.com/"
  });
});

test("requests confirmation for an existing address on another list", async () => {
  const { calls, fetchImpl } = mockBrevo([
    Response.json(list),
    Response.json({ emailBlacklisted: false, listIds: [110] }),
    new Response(null, { status: 201 })
  ]);
  assert.equal(await requestSubscribeNewsletter(email, { env, fetchImpl }), "confirmation_requested");
  assert.equal(calls[2].options.method, "POST");
});

test("leaves current subscribers, blocklisted contacts, and list opt-outs as they are", async () => {
  const contacts = [
    [{ emailBlacklisted: false, listIds: [109] }, "already_subscribed"],
    [{ emailBlacklisted: true, listIds: [109] }, "suppressed"],
    [{ emailBlacklisted: false, listIds: [], listUnsubscribed: [109] }, "suppressed"]
  ];
  for (const [contact, expected] of contacts) {
    const { calls, fetchImpl } = mockBrevo([Response.json(list), Response.json(contact)]);
    assert.equal(await requestSubscribeNewsletter(email, { env, fetchImpl }), expected);
    assert.equal(calls.length, 2);
  }
});

test("stops after missing configuration, a wrong list, or an unverified contact status", async () => {
  const unconfigured = mockBrevo([]);
  await assert.rejects(requestSubscribeNewsletter(email, { env: {}, fetchImpl: unconfigured.fetchImpl }),
    /not configured/);
  assert.equal(unconfigured.calls.length, 0);

  const wrongList = mockBrevo([Response.json({ ...list, name: "Another list" })]);
  await assert.rejects(requestSubscribeNewsletter(email, { env, fetchImpl: wrongList.fetchImpl }),
    /unexpected list/);
  assert.equal(wrongList.calls.length, 1);

  const denied = mockBrevo([Response.json(list), new Response(null, { status: 403 })]);
  await assert.rejects(requestSubscribeNewsletter(email, { env, fetchImpl: denied.fetchImpl }),
    /contact check failed \(403\)/);
  assert.equal(denied.calls.length, 2);
});

test("reports a failed confirmation request without retrying it", async () => {
  const { calls, fetchImpl } = mockBrevo([
    Response.json(list),
    new Response(null, { status: 404 }),
    new Response("Provider response containing contact data", { status: 503 })
  ]);
  await assert.rejects(requestSubscribeNewsletter(email, { env, fetchImpl }),
    { message: "Brevo confirmation request failed (503)." });
  assert.equal(calls.length, 3);
});
