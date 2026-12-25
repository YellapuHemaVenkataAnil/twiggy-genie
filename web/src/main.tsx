import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { GroupPage } from "./components/GroupPage";
import "./index.css";

const group = new URLSearchParams(location.search).get("group");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {group ? <GroupPage code={group} /> : <App />}
  </StrictMode>,
);
