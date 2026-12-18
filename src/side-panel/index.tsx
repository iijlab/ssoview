/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Roboto font: MUI's default
import "@fontsource/roboto/latin-300.css";
import "@fontsource/roboto/latin-400.css";
import "@fontsource/roboto/latin-500.css";
import "@fontsource/roboto/latin-700.css";
// side-panel
import { loadSidePanelPage } from "@/side-panel/load-side-panel-page.tsx";

(async () => {
  const rootElm = document.getElementById("root") as HTMLElement;
  // SidePanel for the active tab, or the error page
  const page = await loadSidePanelPage();
  createRoot(rootElm).render(<StrictMode>{page}</StrictMode>);
})();
