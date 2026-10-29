import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { readLaunchLicence } from "./app/launch-licence";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/screens.css";
import "./styles/guided.css";
import "./styles/ai-guided.css";
import "./styles/ai-expert.css";
import "./styles/fishy.css";
import "./styles/accept.css";
import "./styles/chat.css";
import "./styles/panel.css";
import "./daily/daily.css";
import "./styles/workspace.css";
import "./styles/startup-progress.css";

// The licence is read before the first render, so the first frame already uses the explainer it allows (DESIGN-TIERS 2.7).
void readLaunchLicence().then((launchLicence) => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App launchLicence={launchLicence} />
    </React.StrictMode>,
  );
});
