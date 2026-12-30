import type {AppTheme} from "./app-theme.js";

/** The two modes of each theme. Each person chooses the mode, or lets the device choose. */
export const themeModes = ["light", "dark"] as const;
export type ThemeMode = (typeof themeModes)[number];

/** The colors of one theme in one mode that a brand color and a page of the server need. */
export interface ThemeColors {
  /** Links, selected items, and focus. */
  readonly accent: string;
  /** The background of the main button. */
  readonly action: string;
  readonly border: string;
  /** What opens over the ground. */
  readonly canvas: string;
  readonly field: string;
  readonly ground: string;
  readonly muted: string;
  readonly onAction: string;
  readonly raised: string;
  readonly subtle: string;
  readonly text: string;
}

/**
 * The colors of each theme. The styles of Review in `apps/web` have the same
 * values, and a test compares them.
 */
export const appThemeColors = {
  original: {
    dark: {
      accent: "#b7afff",
      action: "#b7afff",
      border: "#373531",
      canvas: "#1d1c1a",
      field: "#242320",
      ground: "#191816",
      muted: "#a8a8af",
      onAction: "#1b1540",
      raised: "#2a2926",
      subtle: "#c2c2c7",
      text: "#f3f3f4",
    },
    light: {
      accent: "#4936c3",
      action: "#4936c3",
      border: "#e7e4de",
      canvas: "#ffffff",
      field: "#ffffff",
      ground: "#fbfaf7",
      muted: "#615e59",
      onAction: "#ffffff",
      raised: "#f1efea",
      subtle: "#55555b",
      text: "#1b1b1e",
    },
  },
  graphite: {
    dark: {
      accent: "#ededf0",
      action: "#ededf0",
      border: "#2e2e33",
      canvas: "#161618",
      field: "#1d1d20",
      ground: "#111113",
      muted: "#a0a0a9",
      onAction: "#17171a",
      raised: "#242428",
      subtle: "#c0c0c7",
      text: "#f4f4f5",
    },
    light: {
      accent: "#2b2b31",
      action: "#1d1d21",
      border: "#e1e1e6",
      canvas: "#ffffff",
      field: "#ffffff",
      ground: "#f7f7f8",
      muted: "#62626a",
      onAction: "#ffffff",
      raised: "#ececef",
      subtle: "#4e4e55",
      text: "#17171a",
    },
  },
  tide: {
    dark: {
      accent: "#7cc4f2",
      action: "#7cc4f2",
      border: "#263a4a",
      canvas: "#111e29",
      field: "#172633",
      ground: "#0d1720",
      muted: "#95a9b9",
      onAction: "#06243a",
      raised: "#1d2f3e",
      subtle: "#b6c7d5",
      text: "#eaf2f8",
    },
    light: {
      accent: "#0b5c94",
      action: "#0b5c94",
      border: "#d5e1ea",
      canvas: "#ffffff",
      field: "#ffffff",
      ground: "#f3f7fa",
      muted: "#52677a",
      onAction: "#ffffff",
      raised: "#e4edf3",
      subtle: "#43586a",
      text: "#12212e",
    },
  },
  forest: {
    dark: {
      accent: "#9bd6a2",
      action: "#9bd6a2",
      border: "#313d2e",
      canvas: "#192018",
      field: "#20291f",
      ground: "#141a13",
      muted: "#9dab97",
      onAction: "#10301a",
      raised: "#283326",
      subtle: "#bdc9b7",
      text: "#eef3ea",
    },
    light: {
      accent: "#2f6b3a",
      action: "#2f6b3a",
      border: "#dae3d1",
      canvas: "#fdfefb",
      field: "#fdfefb",
      ground: "#f4f7f0",
      muted: "#566351",
      onAction: "#ffffff",
      raised: "#e5ecdd",
      subtle: "#475443",
      text: "#1b2419",
    },
  },
  editorial: {
    dark: {
      accent: "#f0b566",
      action: "#f0b566",
      border: "#3d3328",
      canvas: "#211b15",
      field: "#2a231b",
      ground: "#1b1611",
      muted: "#b0a18f",
      onAction: "#3a2203",
      raised: "#322a21",
      subtle: "#d0c3b3",
      text: "#f6efe5",
    },
    light: {
      accent: "#8a4b08",
      action: "#8a4b08",
      border: "#e6dac8",
      canvas: "#fffdf8",
      field: "#fffdf8",
      ground: "#faf5ec",
      muted: "#6b5a4e",
      onAction: "#ffffff",
      raised: "#efe6d8",
      subtle: "#5c4d42",
      text: "#231a14",
    },
  },
  terminal: {
    dark: {
      accent: "#5ee08a",
      action: "#5ee08a",
      border: "#243029",
      canvas: "#0f1410",
      field: "#151c17",
      ground: "#0b0f0c",
      muted: "#8fa395",
      onAction: "#04210f",
      raised: "#1b231d",
      subtle: "#abbdb0",
      text: "#dbe8de",
    },
    light: {
      accent: "#17663f",
      action: "#17663f",
      border: "#d2d8ca",
      canvas: "#fafbf7",
      field: "#fafbf7",
      ground: "#f1f3ec",
      muted: "#535d50",
      onAction: "#ffffff",
      raised: "#e1e5da",
      subtle: "#444d42",
      text: "#171c16",
    },
  },
  contrast: {
    dark: {
      accent: "#ffd60a",
      action: "#ffd60a",
      border: "#808080",
      canvas: "#000000",
      field: "#000000",
      ground: "#000000",
      muted: "#d0d0d0",
      onAction: "#000000",
      raised: "#1f1f1f",
      subtle: "#e6e6e6",
      text: "#ffffff",
    },
    light: {
      accent: "#0033b8",
      action: "#0033b8",
      border: "#767676",
      canvas: "#ffffff",
      field: "#ffffff",
      ground: "#ffffff",
      muted: "#333333",
      onAction: "#ffffff",
      raised: "#e8e8e8",
      subtle: "#1f1f1f",
      text: "#000000",
    },
  },
} as const satisfies Record<AppTheme, Record<ThemeMode, ThemeColors>>;
