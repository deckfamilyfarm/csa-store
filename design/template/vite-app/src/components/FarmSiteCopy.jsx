import React, { useEffect, useState } from "react";
import { DeckPageHeader } from "./DeckPageHeader.jsx";
import FarmEditorialPage from "./FarmEditorialPage.jsx";
import { FarmEventDetails, FarmEvents } from "./FarmEvents.jsx";
import { getFarmHomeUrl } from "./subscribeNavigation.js";
import publicPages from "../generated/farmSitePages.json";
import { farmStaging } from "../farmStagingMode.js";
import "./farmSiteCopy.css";

const copyBase = "/__farm-copy";
const api = farmStaging ? "/api" : (import.meta.env.VITE_API_BASE || "/api").replace(/\/$/, "");

async function readCopy(file, signal) {
  const response = await fetch(copyBase + file, { signal });
  if (!response.ok) throw new Error("The local farm-site archive is unavailable.");
  return response.json();
}

async function readEvents(path, signal) {
  const slug = path.startsWith("/event-details/") ? path.split("/")[2] : "";
  const response = await fetch(api + "/events" + (slug ? "/" + encodeURIComponent(slug) : ""), { signal });
  const isJson = response.headers.get("content-type")?.includes("application/json");
  if (import.meta.env.VITE_USE_FARM_EVENTS_ARCHIVE && (response.status === 503 || (response.status === 404 && !isJson))) {
    const copy = await readCopy("/index.json", signal);
    if (!slug) return { title: "Farm Events", events: copy.events };
    const id = copy.pages[path]?.id;
    if (!id) return { title: "Event not found", note: "This event is unavailable." };
    const page = await readCopy("/pages/" + id + ".json", signal);
    return { title: page.title, page };
  }
  if (response.status === 404) {
    if (slug && isJson) {
      return { title: "Event not found", note: "This event is unavailable." };
    }
    return {
      title: "Events unavailable",
      note: import.meta.env.DEV
        ? "The API is missing the Events route. Start the API from the same branch as this preview."
        : "Events could not be loaded. Please try again later."
    };
  }
  if (!response.ok) throw new Error("Events could not be loaded.");
  const data = await response.json();
  return slug ? { title: data.event.title, page: data.event } : { title: "Farm Events", events: data.events };
}

function redirectTo(destination, location) {
  const target = new URL(destination, location.origin);
  const fixedKeys = new Set(target.searchParams.keys());
  for (const [key, value] of new URLSearchParams(location.search)) {
    if (!fixedKeys.has(key)) target.searchParams.append(key, value);
  }
  target.hash = location.hash;
  location.replace(target.href);
}

function FarmCopyContent({ view, path }) {
  if (view?.events) return <FarmEvents events={view.events} />;
  if (view?.page?.start) return <FarmEventDetails page={view.page} />;
  if (view?.page?.layout) return <FarmEditorialPage page={view.page} />;
  return <>
    <div className="farm-copy-title">
      <div className="container"><h1>{view?.title || "Deck Family Farm"}</h1></div>
    </div>
    <div className="container farm-copy-body">
      {!view && <p role="status">Loading farm page…</p>}
      {view?.note && <p role="status">{view.note}</p>}
      {view?.page && <>
        {/* The archive builder strips scripts, forms, embeds, and non-allowlisted markup. */}
        <div className="farm-copy-story" dangerouslySetInnerHTML={{ __html: view.page.bodyHtml }} />
        {path === "/dogs" && <p><a className="button alt" href={getFarmHomeUrl() + "?inquiry=dogs#contact"}>Contact the farm about Farm Dogs</a></p>}
      </>}
    </div>
  </>;
}

export default function FarmSiteCopy() {
  const path = window.location.pathname.replace(/\/$/, "");
  const [view, setView] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function loadPage() {
      if (path === "/events" || path.startsWith("/event-details/")) {
        const next = await readEvents(path, signal);
        if (!signal.aborted) setView(next);
        return;
      }
      if (import.meta.env.PROD) {
        const page = publicPages[path];
        setView(page ? { title: page.title, page } : { title: "Page not found", note: "This farm page is unavailable." });
        return;
      }
      const copy = await readCopy("/index.json", signal);
      if (copy.routes[path]) {
        redirectTo(copy.routes[path], window.location);
        return;
      }
      const reference = copy.pages[path];
      if (!reference) return setView({ title: "Page not found", note: "This address is missing from the local farm-site copy." });
      const page = await readCopy("/pages/" + reference.id + ".json", signal);
      setView({ title: page.title, page });
    }
    loadPage().catch(error => {
      if (!signal.aborted) setView({ title: "Page unavailable", note: error.message });
    });
    return () => controller.abort();
  }, [path]);

  useEffect(() => {
    if (view) document.title = view.title + " | Deck Family Farm";
  }, [view]);

  return <div className="subscribe-page farm-copy">
    <DeckPageHeader />
    <main><FarmCopyContent view={view} path={path} /></main>
    <footer className="farm-copy-footer">
      <div className="container"><a href={getFarmHomeUrl()}>Deck Family Farm</a><a href={getFarmHomeUrl() + "#contact"}>Contact</a></div>
    </footer>
  </div>;
}
