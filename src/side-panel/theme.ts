/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import { createTheme } from "@mui/material";

// The theme of the side panel, created once
const theme = createTheme({
  palette: {
    // Always dark, to match the report page
    mode: "dark",
  },
});

export { theme };
