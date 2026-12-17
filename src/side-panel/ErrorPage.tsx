/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import { Box } from "@mui/material";
// side-panel
import { SidePanelThemeProvider } from "@/side-panel/theme/SidePanelThemeProvider.tsx";

// The page in the theme of the side panel, like SidePanel
const ErrorPage = ({ msg, testId }: { msg: string; testId?: string }) => {
  return (
    <SidePanelThemeProvider>
      {/* CssBaseline removes the margin of the body. Keep the one that the page had before. */}
      {/* A little bolder than the body, to be easier to read on the dark background */}
      <Box sx={{ margin: "8px", fontWeight: 500 }}>
        <Box
          component="h1"
          sx={{ color: (theme) => theme.palette.error.main, textAlign: "center" }}
        >
          Internal Error
        </Box>
        <Box component="p" sx={{ fontSize: "large", textAlign: "center", marginBottom: "2rem" }}>
          Please reopen the side panel.
        </Box>
        <Box component="p" sx={{ fontSize: "large" }}>
          Error:
        </Box>
        <Box
          component="pre"
          sx={{
            fontSize: "large",
            paddingLeft: "0.5rem",
            // The normal weight, whether the monospace font has a bolder one or not
            fontWeight: 400,
            // Wrap the message at the width of the side panel, keeping its line breaks
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
          data-testid={testId}
        >
          {msg}
        </Box>
      </Box>
    </SidePanelThemeProvider>
  );
};

export { ErrorPage };
