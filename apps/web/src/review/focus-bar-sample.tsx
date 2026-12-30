import {EllipsisIcon, PencilIcon} from "lucide-react";
import type {CSSProperties} from "react";

import {Icon} from "@/components/icon";
import {t} from "@/language/language";

import {appThemeColors, type ThemeMode} from "../../../../src/core/app-theme-colors.js";
import type {Appearance} from "../../../../src/core/appearance.js";
import {brandColors} from "../../../../src/core/brand-color.js";
import {AppMark} from "./app-mark.tsx";
import {AccessMark, ShareIcon} from "./review-icons.tsx";
import "./focus-bar-sample.css";

interface BarStyles extends CSSProperties {
  readonly [name: `--as-${string}`]: string;
}

/**
 * The bar of an open artifact with one look, over an empty page. It has the
 * styles of the real bar. The letters and the shape come from the look that the
 * screen shows, and the colors from the mode of the sample.
 */
export function FocusBarSample({look: {color, theme}, mode}: {
  readonly look: Appearance;
  readonly mode: ThemeMode;
}) {
  const colors = appThemeColors[theme][mode];
  const {accent, action, fold, onAction, soft} = color === null ? colors : brandColors(color, theme, mode);
  const styles: BarStyles = {
    "--as-action": action,
    "--as-border": colors.border,
    "--as-iris": accent,
    "--as-iris-fold": fold,
    "--as-iris-soft": soft,
    "--as-muted": colors.muted,
    "--as-on-action": onAction,
    "--as-subtle": colors.subtle,
    "--as-surface": colors.canvas,
    "--as-text": colors.text,
  };
  return (
    <div aria-hidden="true" className="as-bar-sample" data-mode={mode} style={styles}>
      <span className="as-bar-sample__page" />
      <div className="as-bar-sample__bar">
        <span className="as-focus-controls__mark">
          <span className="as-focus-mark"><AppMark mode={mode} square /></span>
        </span>
        <div className="as-focus-controls">
          <div className="as-focus-controls__identity">
            <strong>{t("Artifact")}</strong>
            <AccessMark access="account_required" owned />
          </div>
          <div className="as-focus-controls__comment">
            <span className="as-button as-focus-controls__button">
              <Icon icon={PencilIcon} />
              <span className="as-button__label">{t("Comment##the action")}</span>
            </span>
            <span className="as-button as-focus-controls__button as-focus-controls__comments">
              <span className="as-focus-controls__count">3</span>
            </span>
          </div>
          <span className="as-button as-focus-controls__button as-focus-controls__share">
            <ShareIcon />
            <span className="as-button__label">{t("Share")}</span>
          </span>
          <span className="as-button as-focus-controls__icon"><Icon icon={EllipsisIcon} /></span>
        </div>
      </div>
    </div>
  );
}
