import React from "react";
import ReactDOM from "react-dom/client";
import FarmHomepage from "./components/FarmHomepage.jsx";
import FarmSiteCopy from "./components/FarmSiteCopy.jsx";
import FarmStagingCatalog from "./components/FarmStagingCatalog.jsx";
import { usesFarmHomepage, usesFarmSiteCopy } from "./storefrontRouting.js";
import "./styles.css";

const location = window.location.href;
const Page = usesFarmHomepage(location) ? FarmHomepage : usesFarmSiteCopy(location) ? FarmSiteCopy : FarmStagingCatalog;
ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <p role="status" style={{ textAlign: "center", padding: "0.4rem", margin: 0 }}>Staging · synthetic data · checkout and forms disabled</p>
    <Page />
  </React.StrictMode>
);
