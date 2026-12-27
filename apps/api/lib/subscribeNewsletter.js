export const brevoNewsletterList = "Full Farm Confirmed Subscribers";

export async function requestSubscribeNewsletter(email, { env = process.env, fetchImpl = fetch } = {}) {
  const apiKey = env.BREVO_API_KEY?.trim();
  const listId = Number(env.BREVO_NEWSLETTER_LIST_ID);
  const templateId = Number(env.BREVO_NEWSLETTER_DOI_TEMPLATE_ID);
  if (!apiKey || !Number.isSafeInteger(listId) || listId < 1 ||
      !Number.isSafeInteger(templateId) || templateId < 1) {
    throw new Error("Brevo newsletter signup is not configured.");
  }

  const signal = AbortSignal.timeout(4000);
  const request = (path, options) => fetchImpl(`https://api.brevo.com/v3${path}`, {
    ...options,
    headers: { "api-key": apiKey, "Content-Type": "application/json" },
    redirect: "error",
    signal
  });

  const listResponse = await request(`/contacts/lists/${listId}`);
  if (!listResponse.ok) throw new Error(`Brevo list check failed (${listResponse.status}).`);
  const list = await listResponse.json();
  if (list.id !== listId || list.name !== brevoNewsletterList) {
    throw new Error("Brevo newsletter signup points to an unexpected list.");
  }

  const contactResponse = await request(`/contacts/${encodeURIComponent(email)}?identifierType=email_id`);
  if (contactResponse.ok) {
    const contact = await contactResponse.json();
    if (typeof contact.emailBlacklisted !== "boolean" || !Array.isArray(contact.listIds) ||
        (contact.listUnsubscribed != null && !Array.isArray(contact.listUnsubscribed))) {
      throw new Error("Brevo contact status could not be verified.");
    }
    if (contact.emailBlacklisted || contact.listUnsubscribed?.includes(listId)) return "suppressed";
    if (contact.listIds.includes(listId)) return "already_subscribed";
  } else if (contactResponse.status !== 404) {
    throw new Error(`Brevo contact check failed (${contactResponse.status}).`);
  }

  const confirmation = await request("/contacts/doubleOptinConfirmation", {
    method: "POST",
    body: JSON.stringify({
      email,
      includeListIds: [listId],
      templateId,
      redirectionUrl: "https://subscribe.deckfamilyfarm.com/"
    })
  });
  if (!confirmation.ok) throw new Error(`Brevo confirmation request failed (${confirmation.status}).`);
  return "confirmation_requested";
}
