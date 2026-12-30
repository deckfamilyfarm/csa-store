import React, { useState } from "react";
import { farmStaging } from "../farmStagingMode.js";

const apiBase = (import.meta.env.VITE_API_BASE || "/api").replace(/\/$/, "");
const topics = [
  ["general", "General farm inquiry"],
  ["education", "Farm Education"],
  ["dogs", "Farm Dogs"],
  ["csa", "Full Farm CSA"]
];

export function FarmContactForm() {
  const requestedTopic = new URLSearchParams(window.location.search).get("inquiry");
  const [state, setState] = useState({ pending: false });
  const initialTopic = topics.some(([value]) => value === requestedTopic) ? requestedTopic : "general";

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setState({ pending: true });
    try {
      const response = await fetch(`${apiBase}/farm/contact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data)
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) throw new Error(result?.error || "The form is unavailable. Please email us directly.");
      form.reset();
      setState({ pending: false, sent: true });
    } catch (error) {
      setState({ pending: false, error: error.message });
    }
  }

  if (farmStaging) return <p>Contact submissions are disabled in staging.</p>;
  return <form className="farm-contact-form" aria-labelledby="farm-contact-title" onSubmit={submit}>
    <label>Inquiry topic<select name="topic" defaultValue={initialTopic}>
      {topics.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label>Name<input name="name" autoComplete="name" maxLength={120} required /></label>
    <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
    <label>Message<textarea name="message" rows={4} maxLength={4000} required /></label>
    <div hidden><label>Leave this field blank<input name="website" autoComplete="off" tabIndex={-1} /></label></div>
    <button className="button" type="submit" disabled={state.pending}>{state.pending ? "Sending…" : "Send inquiry"}</button>
    {state.sent && <p role="status">Your message was sent.</p>}
    {state.error && <p role="alert">{state.error}</p>}
  </form>;
}
