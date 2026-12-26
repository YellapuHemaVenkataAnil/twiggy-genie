import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { GroupPage } from "./components/GroupPage";
import "./index.css";

const group = new URLSearchParams(location.search).get("group");

// Makes the site installable, and shows a clear page when there is no connection.
if (import.meta.env.PROD) navigator.serviceWorker?.register("/sw.js").catch(() => {});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {group ? <GroupPage code={group} /> : <App />}
  </StrictMode>,
);
