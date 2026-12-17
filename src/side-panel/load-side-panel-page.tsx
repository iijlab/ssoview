/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import type { ReactElement } from "react";
// side-panel
import { SidePanel } from "@/side-panel/SidePanel.tsx";
import { ErrorPage } from "@/side-panel/ErrorPage.tsx";
import { catchError } from "@/side-panel/error/catch-error.ts";
import { errorMessage } from "@/side-panel/error/error-message.ts";
// local
import { getActiveTabId } from "@/common/utils/chrome-tabs.ts";

/**
 * Returns the page to show in the side panel: SidePanel for the active tab, or the error page if
 * the tab is not found.
 *
 * This is a function, not a component, so its name is in camelCase. It is async, and a
 * component cannot be async outside React Server Components: index.tsx awaits it before
 * rendering, so that SidePanel gets the tab id as a prop.
 */
const loadSidePanelPage = async (): Promise<ReactElement> => {
  // getActiveTabId returns an Error, but chrome.tabs.query can also throw. Show the error page
  // in both cases, instead of leaving the side panel blank.
  const tabId = await catchError(() => getActiveTabId());
  if (tabId instanceof Error) {
    console.error("Failed to get active tabId:", tabId);
    const message = errorMessage(tabId);
    return (
      <ErrorPage
        msg={
          message !== undefined
            ? `Failed to get active tabId: ${message}`
            : "Failed to get active tabId"
        }
      />
    );
  }
  return <SidePanel tabId={tabId} />;
};

export { loadSidePanelPage };
