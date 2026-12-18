/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import type { ReactNode } from "react";
import { CssBaseline, ThemeProvider } from "@mui/material";
// side-panel
import { theme } from "@/side-panel/theme/theme.ts";

// Applies the theme of the side panel to the page, including its background
const SidePanelThemeProvider = ({ children }: { children: ReactNode }) => {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {children}
    </ThemeProvider>
  );
};

export { SidePanelThemeProvider };
