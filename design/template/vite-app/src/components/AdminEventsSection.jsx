import React, { useEffect, useState } from "react";
import { adminDownload, adminGet } from "../adminApi.js";
import { adminResponseError } from "../adminErrors.js";
import { fromPacificEventInput, pacificEventInput } from "./farmEventDates.js";
import { getFarmPageUrl } from "./subscribeNavigation.js";
import "./adminEvents.css";

const api = import.meta.env.VITE_API_BASE || "/api";
const emptyDraft = { title: "", start: "", end: "", venue: "", summary: "", description: "", coverId: null };

function EventPhoto({ photo, coverId, token }) {
  const [preview, setPreview] = useState("");
  useEffect(() => {
    let discarded = false;
    let url;
    setPreview("");
    const image = photo ? Promise.resolve(photo) : coverId
      ? adminDownload(`events/images/${coverId}`, token).then(result => result.blob)
      : null;
    image?.then(blob => {
      if (discarded) return;
      url = URL.createObjectURL(blob);
      setPreview(url);
    }).catch(() => {});
    return () => {
      discarded = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo, coverId, token]);
  return preview && <img className="admin-event-photo" src={preview} alt="Event cover preview" />;
}

export function AdminEventsSection({ token }) {
  const [events, setEvents] = useState([]);
  const [record, setRecord] = useState(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let current = true;
    setLoading(true);
    adminGet("events", token).then(data => {
      if (current) setEvents(data.events);
    }).catch(failure => {
      if (current) setError(failure.message);
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [token]);

  function openEvent(entry) {
    setRecord(entry);
    setDraft(entry ? {
      ...entry.draft, start: pacificEventInput(entry.draft.start), end: pacificEventInput(entry.draft.end)
    } : emptyDraft);
    setPhoto(null);
    setError("");
    setMessage("");
  }

  const change = field => event => setDraft(previous => ({ ...previous, [field]: event.target.value }));

  async function save(event) {
    event.preventDefault();
    const publication = event.nativeEvent.submitter?.value || "draft";
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = new FormData();
      payload.set("payload", JSON.stringify({
        publication, revision: record?.revision, event: {
          ...draft,
          start: fromPacificEventInput(draft.start, record?.draft.start),
          end: draft.end ? fromPacificEventInput(draft.end, record?.draft.end) : null
        }
      }));
      if (photo) payload.set("photo", photo);
      const path = record ? `/${record.id}` : "";
      const response = await fetch(`${api}/admin/events${path}`, {
        method: record ? "PUT" : "POST", headers: { Authorization: `Bearer ${token}` }, body: payload
      });
      if (!response.ok) throw await adminResponseError(response, "The event could not be saved.");
      const { event: saved } = await response.json();
      setEvents(previous => record ? previous.map(item => item.id === saved.id ? saved : item) : [saved, ...previous]);
      openEvent(saved);
      setMessage({ publish: "Event published.", draft: "Draft saved.", unpublish: "Event unpublished." }[publication]);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="admin-events">
    <div className="admin-event-list">
      <button type="button" className="button alt" onClick={() => openEvent(null)} disabled={busy || loading}>Add event</button>
      {loading && <p role="status">Loading events…</p>}
      <ul>
        {events.map(item => <li key={item.id}>
          <button type="button" onClick={() => openEvent(item)} disabled={busy} aria-current={record?.id === item.id ? "true" : undefined}>
            <strong>{item.draft.title}</strong>
            <span>{pacificEventInput(item.draft.start).slice(0, 10)} · {item.published ? (item.hasDraftChanges ? "Published, with draft changes" : "Published") : "Draft"}</span>
          </button>
        </li>)}
      </ul>
    </div>

    <form className="admin-event-editor" key={`${record?.id || "new"}:${record?.revision || 0}`} onSubmit={save}>
      <h2>{record ? "Edit event" : "Add event"}</h2>
      {record?.published && <p><a href={getFarmPageUrl(`/event-details/${record.slug}`)}>View published event</a></p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <fieldset disabled={busy || loading}>
        <label>Event title<input className="input" value={draft.title} onChange={change("title")} maxLength={150} required /></label>
        <div className="admin-event-dates">
          <label>Starts (Pacific time)<input className="input" type="datetime-local" value={draft.start} onChange={change("start")} required /></label>
          <label>Ends (Pacific time)<input className="input" type="datetime-local" value={draft.end} onChange={change("end")} /></label>
        </div>
        <label>Location<input className="input" value={draft.venue} onChange={change("venue")} maxLength={240} required /></label>
        <label>Short summary<input className="input" value={draft.summary} onChange={change("summary")} maxLength={500} /></label>
        <label>Event description<textarea className="input" value={draft.description} onChange={change("description")} rows={8} maxLength={24000} /></label>
        <label>Cover photo<input type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heif,image/gif" onChange={event => setPhoto(event.target.files[0] || null)} /></label>
        <EventPhoto photo={photo} coverId={draft.coverId} token={token} />
        {draft.coverId && !photo && <button type="button" className="button alt" onClick={() => setDraft(previous => ({ ...previous, coverId: null }))}>Remove photo</button>}
        <div className="admin-event-actions">
          <button className="button alt" type="submit" value="draft">Save draft</button>
          <button className="button" type="submit" value="publish">{record?.published ? "Publish changes" : "Publish event"}</button>
          {record?.published && <button className="button alt" type="submit" value="unpublish">Unpublish</button>}
        </div>
      </fieldset>
    </form>
  </div>;
}
