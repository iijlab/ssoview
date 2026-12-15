/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import { createTheme, type Theme } from "@mui/material";
import { grey, lightGreen } from "@mui/material/colors";

// The colors of the side panel that MUI's palette does not have
declare module "@mui/material/styles" {
  interface Palette {
    scrollbar: { thumb: string; thumbHover: string };
    recording: string;
  }
  interface PaletteOptions {
    scrollbar?: { thumb: string; thumbHover: string };
    recording?: string;
  }
}

// The theme of the side panel, created once
const theme = createTheme({
  palette: {
    // Always dark, to match the report page
    mode: "dark",
    // The thumb of the scrollbars of the lists
    scrollbar: { thumb: grey[700], thumbHover: grey[600] },
    // The dot shown while recording
    recording: lightGreen.A400,
  },
});

// The scrollbar of a scrolling list, for its sx
const scrollbarSx = (theme: Theme) => ({
  "&::-webkit-scrollbar": {
    width: "12px", // 8 + 2(left) + 2(right)
  },
  "&::-webkit-scrollbar-thumb": {
    backgroundColor: theme.palette.scrollbar.thumb,
    borderRadius: "4px",
    borderLeft: "2px solid transparent",
    borderRight: "2px solid transparent",
    backgroundClip: "padding-box",
  },
  "&::-webkit-scrollbar-thumb:hover": {
    backgroundColor: theme.palette.scrollbar.thumbHover,
  },
});

export { scrollbarSx, theme };
