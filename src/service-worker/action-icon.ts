/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

// react
import { lightGreen } from "@mui/material/colors";

const BadgeColor = {
  REC_TEXT: "#000000FF", // Black
  REC_BACKGROUND: lightGreen["A400"],
} as const;

type BadgeColor = (typeof BadgeColor)[keyof typeof BadgeColor];

const IconPath = {
  ACTIVE: {
    16: "images/icon-active16.png",
    24: "images/icon-active24.png",
    32: "images/icon-active32.png",
  },
  DEFAULT: {
    16: "images/icon16.png",
    24: "images/icon24.png",
    32: "images/icon32.png",
  },
} as const;

type IconPath = (typeof IconPath)[keyof typeof IconPath];

export { BadgeColor, IconPath };

const hideBadge = () => {
  chrome.action.setBadgeText({ text: "" }, () => {});
};

const showBadge = (text: string, textColor: string, backgroundColor: string) => {
  chrome.action.setBadgeBackgroundColor({ color: backgroundColor }, () => {});
  chrome.action.setBadgeTextColor({ color: textColor }, () => {});
  chrome.action.setBadgeText({ text: text }, () => {});
};

export { hideBadge, showBadge };
