import React from "react";
import ReactDOM from "react-dom/client";
import { StoreRouter } from "./components/StoreRouter.jsx";
import { connectedPreviewUrl, previewExperience } from "./storefrontRouting.js";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {previewExperience(window.location.hostname) && <aside className="container">
      <p>Staff preview. {import.meta.env.VITE_FARM_STAFF_VIEW_ONLY === 'true' ? 'Public site review.' : 'Changes affect the live store.'} <a href={connectedPreviewUrl("/admin")}>Open admin</a></p>
      <form method="post" action="/_staff-preview/logout"><button type="submit">Sign out of preview</button></form>
    </aside>}
    <StoreRouter />
  </React.StrictMode>
);
