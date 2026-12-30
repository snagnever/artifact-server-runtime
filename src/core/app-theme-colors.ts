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
  /** The folded corner of the mark. It is a decoration. */
  readonly fold: string;
  readonly ground: string;
  readonly muted: string;
  readonly onAction: string;
  readonly raised: string;
  /** The background of a selected row and of a number. */
  readonly soft: string;
  readonly subtle: string;
  readonly text: string;
}

/**
 * The colors of each theme. The styles of Review in `apps/web` have the same
 * values, and a test compares them.
 */
export const appThemeColors = {
  terracotta: {
    dark: {
      accent: "#e8957a",
      action: "#bd5938",
      border: "#454440",
      canvas: "#30302e",
      field: "#30302e",
      fold: "#b5684c",
      ground: "#262624",
      muted: "#b3b0a6",
      onAction: "#ffffff",
      raised: "#3a3a37",
      soft: "#3f3e3a",
      subtle: "#cfccc2",
      text: "#faf9f5",
    },
    light: {
      accent: "#a34a2a",
      action: "#bd5938",
      border: "#e4e0d5",
      canvas: "#ffffff",
      field: "#ffffff",
      fold: "#d98a6c",
      ground: "#faf9f5",
      muted: "#63625b",
      onAction: "#ffffff",
      raised: "#f0eee6",
      soft: "#ece9df",
      subtle: "#4d4c48",
      text: "#1f1e1d",
    },
  },
  original: {
    dark: {
      accent: "#b7afff",
      action: "#b7afff",
      border: "#373531",
      canvas: "#1d1c1a",
      field: "#242320",
      fold: "#8b7fe0",
      ground: "#191816",
      muted: "#a8a8af",
      onAction: "#1b1540",
      raised: "#2a2926",
      soft: "#2b2841",
      subtle: "#c2c2c7",
      text: "#f3f3f4",
    },
    light: {
      accent: "#4936c3",
      action: "#4936c3",
      border: "#e7e4de",
      canvas: "#ffffff",
      field: "#ffffff",
      fold: "#7a69e0",
      ground: "#fbfaf7",
      muted: "#615e59",
      onAction: "#ffffff",
      raised: "#f1efea",
      soft: "#e8e5fa",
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
      fold: "#8d8d98",
      ground: "#111113",
      muted: "#a0a0a9",
      onAction: "#17171a",
      raised: "#242428",
      soft: "#2c2c32",
      subtle: "#c0c0c7",
      text: "#f4f4f5",
    },
    light: {
      accent: "#2b2b31",
      action: "#1d1d21",
      border: "#e1e1e6",
      canvas: "#ffffff",
      field: "#ffffff",
      fold: "#7a7a85",
      ground: "#f7f7f8",
      muted: "#62626a",
      onAction: "#ffffff",
      raised: "#ececef",
      soft: "#e4e4e9",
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
      fold: "#4a93c7",
      ground: "#0d1720",
      muted: "#95a9b9",
      onAction: "#06243a",
      raised: "#1d2f3e",
      soft: "#16374f",
      subtle: "#b6c7d5",
      text: "#eaf2f8",
    },
    light: {
      accent: "#0b5c94",
      action: "#0b5c94",
      border: "#d5e1ea",
      canvas: "#ffffff",
      field: "#ffffff",
      fold: "#4a93c7",
      ground: "#f3f7fa",
      muted: "#52677a",
      onAction: "#ffffff",
      raised: "#e4edf3",
      soft: "#d7e9f6",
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
      fold: "#6ba276",
      ground: "#141a13",
      muted: "#9dab97",
      onAction: "#10301a",
      raised: "#283326",
      soft: "#25402a",
      subtle: "#bdc9b7",
      text: "#eef3ea",
    },
    light: {
      accent: "#2f6b3a",
      action: "#2f6b3a",
      border: "#dae3d1",
      canvas: "#fdfefb",
      field: "#fdfefb",
      fold: "#6ba276",
      ground: "#f4f7f0",
      muted: "#566351",
      onAction: "#ffffff",
      raised: "#e5ecdd",
      soft: "#d8ead6",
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
      fold: "#b98235",
      ground: "#1b1611",
      muted: "#b0a18f",
      onAction: "#3a2203",
      raised: "#322a21",
      soft: "#45321a",
      subtle: "#d0c3b3",
      text: "#f6efe5",
    },
    light: {
      accent: "#8a4b08",
      action: "#8a4b08",
      border: "#e6dac8",
      canvas: "#fffdf8",
      field: "#fffdf8",
      fold: "#c98a3c",
      ground: "#faf5ec",
      muted: "#6b5a4e",
      onAction: "#ffffff",
      raised: "#efe6d8",
      soft: "#f5e3c6",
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
      fold: "#35a862",
      ground: "#0b0f0c",
      muted: "#8fa395",
      onAction: "#04210f",
      raised: "#1b231d",
      soft: "#143322",
      subtle: "#abbdb0",
      text: "#dbe8de",
    },
    light: {
      accent: "#17663f",
      action: "#17663f",
      border: "#d2d8ca",
      canvas: "#fafbf7",
      field: "#fafbf7",
      fold: "#4f9c73",
      ground: "#f1f3ec",
      muted: "#535d50",
      onAction: "#ffffff",
      raised: "#e1e5da",
      soft: "#d2e8d8",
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
      fold: "#ccab08",
      ground: "#000000",
      muted: "#d0d0d0",
      onAction: "#000000",
      raised: "#1f1f1f",
      soft: "#3d3400",
      subtle: "#e6e6e6",
      text: "#ffffff",
    },
    light: {
      accent: "#0033b8",
      action: "#0033b8",
      border: "#767676",
      canvas: "#ffffff",
      field: "#ffffff",
      fold: "#3d63cc",
      ground: "#ffffff",
      muted: "#333333",
      onAction: "#ffffff",
      raised: "#e8e8e8",
      soft: "#cfdcff",
      subtle: "#1f1f1f",
      text: "#000000",
    },
  },
} as const satisfies Record<AppTheme, Record<ThemeMode, ThemeColors>>;
