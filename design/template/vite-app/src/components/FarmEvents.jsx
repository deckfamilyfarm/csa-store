import React from "react";
import { farmEventStatus, splitFarmEvents } from "./farmEventDates.js";
import { getNewsletterMenuUrl } from "./subscribeNavigation.js";
import "./farmEvents.css";

const dayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
  year: "numeric"
});

const statusLabels = { upcoming: "Upcoming event", ongoing: "Happening now", past: "Past event" };
const dateTimeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"
});

function eventDate(event, formatter) {
  const start = new Date(event.start);
  return event.end ? formatter.formatRange(start, new Date(event.end)) : formatter.format(start);
}

function eventLocation(venue) {
  const parts = (venue || "").split(", ");
  return parts.filter((part, index) => part !== "USA" && part !== parts[index - 1]).join(", ");
}

function EventCards({ events, archive, now }) {
  return <ul className="farm-events-cards">
    {events.map(event => <li key={event.path}>
      <a className="farm-event-card" href={event.path}>
        <div className="farm-event-card-image">
          {event.cover && <img src={event.cover} alt="" loading="lazy" />}
        </div>
        <div className="farm-event-card-copy">
          <p className="farm-event-card-date">
            {farmEventStatus(event, now) === "ongoing" && <span>Happening now · </span>}
            <time dateTime={event.start}>{eventDate(event, archive ? dayFormat : dateTimeFormat)}</time>
          </p>
          <h3>{event.title}</h3>
          <p className="farm-event-card-place">{eventLocation(event.venue)}</p>
          <span className="farm-event-card-link" aria-hidden="true">Event details →</span>
        </div>
      </a>
    </li>)}
  </ul>;
}

export function FarmEvents({ events }) {
  const now = Date.now();
  const { upcoming, past } = splitFarmEvents(events, now);
  return <div className="farm-events">
    <div className="farm-events-banner">
      <div className="container farm-events-banner-inner">
        <div>
          <h1>Farm Events</h1>
          <p>Farm tours, seasonal gatherings, and time with the Deck Family Farm community.</p>
        </div>
        {past.length > 0 && <a href="#past-events">Browse past events <span aria-hidden="true">↓</span></a>}
      </div>
    </div>

    <section aria-labelledby="upcoming-events" className="container farm-events-section">
      <h2 id="upcoming-events">Upcoming events</h2>
      {upcoming.length ? <EventCards events={upcoming} now={now} /> :
        <div className="farm-events-empty">
          <div>
            <h3>Stay tuned</h3>
            <p>We don’t have any upcoming events posted yet. Watch the newsletter for the next farm event.</p>
          </div>
          <a className="button alt" href={getNewsletterMenuUrl()}>Read the newsletter</a>
        </div>}
    </section>

    {past.length > 0 && <section className="container farm-events-section farm-events-archive" aria-labelledby="past-events">
      <h2 id="past-events">Past events</h2>
      <EventCards events={past} archive now={now} />
    </section>}
  </div>;
}

export function FarmEventDetails({ page }) {
  return <article className="farm-events">
    <header className="farm-events-banner">
      <div className="container">
        <a href="/events" className="farm-event-back">← All farm events</a>
        <p className="farm-event-card-date">{statusLabels[farmEventStatus(page)]}</p>
        <h1>{page.title}</h1>
      </div>
    </header>
    <div className="container farm-event-detail-grid">
      <div>
        {page.summary && <p className="farm-event-summary">{page.summary}</p>}
        <section className="farm-event-when" aria-labelledby="event-time-location">
          <h2 id="event-time-location">Time &amp; location</h2>
          <time dateTime={page.start}>{eventDate(page, dateTimeFormat)} (Pacific)</time>
          <p>{eventLocation(page.venue)}</p>
        </section>
        {(page.description || page.bodyHtml) && <section className="farm-event-about" aria-labelledby="event-about">
          <h2 id="event-about">About the event</h2>
          {page.description ? <p className="farm-event-description">{page.description}</p> :
            <div className="farm-copy-story" dangerouslySetInnerHTML={{ __html: page.bodyHtml }} />}
        </section>}
      </div>
      {page.cover && <img className="farm-event-detail-image" src={page.cover} alt="" />}
    </div>
  </article>;
}
