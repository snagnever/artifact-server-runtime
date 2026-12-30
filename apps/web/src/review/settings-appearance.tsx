import {type CSSProperties, type ReactNode, useCallback, useEffect, useId, useRef, useState} from "react";

import {api} from "@/api/client";
import type {AppearanceSettings} from "@/api/appearance";
import {ErrorPanel, PageHeader} from "@/components/product";
import {Button} from "@/components/ui/button";
import {type PlainMessage, t} from "@/language/language";
import {errorMessage} from "@/lib/presentation";

import {type AppTheme, appThemes} from "../../../../src/core/app-theme.js";
import {appThemeColors, type ThemeMode, themeModes} from "../../../../src/core/app-theme-colors.js";
import {type Appearance, appliedAppearance} from "../../../../src/core/appearance.js";
import {brandColors, readBrandColor} from "../../../../src/core/brand-color.js";
import {previewAppearance, showSavedAppearance} from "./app-appearance.ts";
import {logoFileTypes, preparedLogo} from "./app-logo-file.ts";
import {FocusBarSample} from "./focus-bar-sample.tsx";
import {useReviewTheme} from "./review-theme.ts";
import "./settings-appearance.css";

type ChosenLook = AppearanceSettings["chosen"];

/** The name and the character of each theme. */
const themeTexts = {
  contrast: {about: "Black, white, and strong lines", name: "High contrast"},
  editorial: {about: "Paper, serif titles, ochre", name: "Editorial"},
  forest: {about: "Green, round corners", name: "Forest"},
  graphite: {about: "Neutral grays", name: "Graphite"},
  original: {about: "Violet on a warm ground", name: "Original##theme"},
  terminal: {about: "One monospaced font, no round corners", name: "Terminal"},
  terracotta: {about: "Ivory, serif titles, terracotta", name: "Terracotta"},
  tide: {about: "Blue, almost square corners", name: "Tide"},
} as const satisfies Record<AppTheme, {readonly about: PlainMessage; readonly name: PlainMessage}>;

const modeNames = {dark: "Dark", light: "Light"} as const satisfies Record<ThemeMode, PlainMessage>;

/** The theme, the brand color, and the logo of all members, for an administrator. */
export function AppearanceScreen() {
  const [saved, setSaved] = useState<AppearanceSettings | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const load = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      setSaved(await api.appearance());
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("The appearance could not be loaded.")));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const accept = useCallback(async (next: AppearanceSettings): Promise<void> => {
    setSaved(next);
    await showSavedAppearance(next);
  }, []);
  return (
    <div className="as-appearance">
      <PageHeader
        description={t("How the screens look for all members. Each person still chooses light or dark. The artifacts do not change.")}
        title={t("Appearance")}
      />
      {error === null ? null : <ErrorPanel error={error} onRetry={() => void load()} />}
      {error === null && saved === null ? <p role="status">{t("Loading the appearance…")}</p> : null}
      {saved === null ? null : (
        <>
          <LookForm onSaved={accept} saved={saved} />
          <LogoSection logos={saved.logos} onSaved={accept} theme={saved.theme} />
        </>
      )}
    </div>
  );
}

/** Try a theme and a color in this tab, and then save them for everyone. */
function LookForm({onSaved, saved}: {
  readonly onSaved: (next: AppearanceSettings) => Promise<void>;
  readonly saved: AppearanceSettings;
}) {
  const [draft, setDraft] = useState<ChosenLook>(saved.chosen);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const applied = appliedAppearance(draft, saved.default);
  const changed = draft.theme !== saved.chosen.theme || draft.color !== saved.chosen.color;
  const isDefault = draft.theme === null && draft.color === null;

  const change = (next: ChosenLook): void => {
    setDraft(next);
    setError(null);
    previewAppearance(appliedAppearance(next, saved.default));
  };
  // The look that nobody saved ends with this screen.
  useEffect(() => () => previewAppearance(null), []);

  const save = async (): Promise<void> => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await onSaved(await api.setAppearance(draft));
      previewAppearance(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("The appearance could not be saved.")));
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      className="as-appearance__form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <ThemeField
        look={applied}
        onChange={(theme) => change({...draft, theme})}
      />
      <ColorField
        look={applied}
        onChange={(color) => change({
          color,
          // A default color applies only with the default theme.
          theme: color === null && saved.default.color !== null ? applied.theme : draft.theme,
        })}
      />
      <BarSection look={applied} />
      <div className="as-appearance__actions" data-changed={changed}>
        <Button disabled={!changed || pending} type="submit">
          {pending ? t("Saving…") : t("Save for all members")}
        </Button>
        {changed ? (
          <Button disabled={pending} onClick={() => change(saved.chosen)} type="button" variant="outline">
            {t("Discard")}
          </Button>
        ) : null}
        {isDefault ? null : (
          <Button
            disabled={pending}
            onClick={() => change({color: null, theme: null})}
            type="button"
            variant="ghost"
          >
            {t("Use the default of this server")}
          </Button>
        )}
        <p role="status">
          {changed ? t("Only you see this look until you save it.") : null}
        </p>
      </div>
      {error === null ? null : <p className="as-appearance__error" role="alert">{errorMessage(error)}</p>}
    </form>
  );
}

function ThemeField({look, onChange}: {
  readonly look: Appearance;
  readonly onChange: (theme: AppTheme) => void;
}) {
  const name = useId();
  const {dark} = useReviewTheme();
  return (
    <fieldset className="as-appearance__section">
      <legend>{t("Theme")}</legend>
      <div className="as-theme-cards">
        {appThemes.map((theme) => {
          const {about, name: title} = themeTexts[theme];
          return (
            <label key={theme}>
              <input
                checked={look.theme === theme}
                name={name}
                onChange={() => onChange(theme)}
                type="radio"
                value={theme}
              />
              <LookSample look={{color: look.color, theme}} mode={dark ? "dark" : "light"} />
              <span>
                <strong>{t(title)}</strong>
                <small>{t(about)}</small>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

interface SampleStyles extends CSSProperties {
  readonly [name: `--sample-${string}`]: string;
}

/** A small picture of a screen with one look. */
function LookSample({look: {color, theme}, mode}: {
  readonly look: Appearance;
  readonly mode: ThemeMode;
}) {
  const colors = appThemeColors[theme][mode];
  const {accent, action, onAction} = color === null ? colors : brandColors(color, theme, mode);
  const styles: SampleStyles = {
    "--sample-accent": accent,
    "--sample-action": action,
    "--sample-border": colors.border,
    "--sample-canvas": colors.canvas,
    "--sample-ground": colors.ground,
    "--sample-muted": colors.muted,
    "--sample-on-action": onAction,
    "--sample-text": colors.text,
  };
  return (
    <span aria-hidden="true" className="as-look-sample" data-theme={theme} style={styles}>
      <span className="as-look-sample__title">Aa</span>
      <span className="as-look-sample__line" />
      <span className="as-look-sample__line" />
      <span className="as-look-sample__row">
        <span className="as-look-sample__button">Aa</span>
        <span className="as-look-sample__link">Aa</span>
      </span>
    </span>
  );
}

function ColorField({look, onChange}: {
  readonly look: Appearance;
  readonly onChange: (color: string | null) => void;
}) {
  const id = useId();
  const {dark} = useReviewTheme();
  const themeColor = appThemeColors[look.theme][dark ? "dark" : "light"].action;
  // The text that is not a color yet. Null shows the color of the look.
  const [text, setText] = useState<string | null>(null);
  const invalid = text !== null && readBrandColor(text) === null;
  return (
    <fieldset className="as-appearance__section">
      <legend>{t("Brand color")}</legend>
      <p id={`${id}-help`}>
        {t("The main buttons and the links use this color. Where a text would be difficult to read, the app makes the color darker or lighter.")}
      </p>
      <div className="as-brand-color">
        <input
          aria-label={t("Select the brand color")}
          onChange={(event) => {
            setText(null);
            onChange(event.currentTarget.value);
          }}
          type="color"
          value={look.color ?? themeColor}
        />
        <input
          aria-describedby={`${id}-help`}
          aria-invalid={invalid}
          aria-label={t("Brand color, such as #1a7f5a")}
          className="as-brand-color__text"
          onBlur={() => { if (!invalid) setText(null); }}
          onChange={(event) => {
            const next = event.currentTarget.value;
            setText(next);
            const color = readBrandColor(next.startsWith("#") ? next : `#${next}`);
            if (color !== null) onChange(color);
          }}
          placeholder={t("Color of the theme")}
          spellCheck={false}
          type="text"
          value={text ?? look.color ?? ""}
        />
        {look.color === null ? null : (
          <Button
            onClick={() => {
              setText(null);
              onChange(null);
            }}
            type="button"
            variant="ghost"
          >
            {t("Use the color of the theme")}
          </Button>
        )}
      </div>
      {invalid ? <p className="as-appearance__error" role="alert">{t("Write a color such as #1a7f5a.")}</p> : null}
      <div className="as-brand-color__modes">
        {themeModes.map((mode) => (
          <figure key={mode}>
            <LookSample look={look} mode={mode} />
            <figcaption>{t(modeNames[mode])}</figcaption>
          </figure>
        ))}
      </div>
    </fieldset>
  );
}

/** The bar of an open artifact in both modes, with the look and with the saved logo. */
function BarSection({look}: {readonly look: Appearance}) {
  return (
    <section className="as-appearance__section">
      <h2>{t("Bar of the open artifact")}</h2>
      <p>{t("This bar appears over each artifact that a member opens. It shows the logo only if the image is square.")}</p>
      <div className="as-bar-samples">
        {themeModes.map((mode) => (
          <figure key={mode}>
            <FocusBarSample look={look} mode={mode} />
            <figcaption>{t(modeNames[mode])}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

function LogoSection({logos, onSaved, theme}: {
  readonly logos: AppearanceSettings["logos"];
  readonly onSaved: (next: AppearanceSettings) => Promise<void>;
  readonly theme: AppTheme;
}) {
  return (
    <section className="as-appearance__section">
      <h2>{t("Logo")}</h2>
      <p>
        {t("It replaces the logo of Artifact Lib at the top of the screens, and changes for all members immediately. A square image also appears in the full-screen bar. SVG, PNG, JPEG, or WebP.")}
      </p>
      <div className="as-logo-fields">
        <LogoField
          fallback={logos.dark === null ? t("No logo") : t("Uses the logo for dark")}
          mode="light"
          onSaved={onSaved}
          theme={theme}
          title={t("Logo for light")}
          url={logos.light}
        />
        <LogoField
          fallback={logos.light === null ? t("No logo") : t("Uses the logo for light")}
          mode="dark"
          onSaved={onSaved}
          theme={theme}
          title={t("Logo for dark")}
          url={logos.dark}
        />
      </div>
    </section>
  );
}

function LogoField({fallback, mode, onSaved, theme, title, url}: {
  readonly fallback: ReactNode;
  readonly mode: ThemeMode;
  readonly onSaved: (next: AppearanceSettings) => Promise<void>;
  readonly theme: AppTheme;
  readonly title: string;
  readonly url: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const change = async (file: File | null): Promise<void> => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const image = file === null ? null : await preparedLogo(file);
      await onSaved(await api.setAppearanceLogo(mode, image));
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("The logo could not be saved.")));
    } finally {
      setPending(false);
    }
  };
  const {ground, muted} = appThemeColors[theme][mode];
  return (
    <div aria-label={title} className="as-logo-field" role="group">
      <strong>{title}</strong>
      <div className="as-logo-field__place" style={{backgroundColor: ground, color: muted}}>
        {url === null ? <span>{fallback}</span> : <img alt={title} src={url} />}
      </div>
      <input
        accept={logoFileTypes}
        aria-label={title}
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0] ?? null;
          // The same file can be selected again after an error.
          event.currentTarget.value = "";
          if (file !== null) void change(file);
        }}
        ref={input}
        type="file"
      />
      <div>
        <Button disabled={pending} onClick={() => input.current?.click()} type="button" variant="outline">
          {pending ? t("Saving…") : url === null ? t("Select an image") : t("Replace")}
        </Button>
        {url === null ? null : (
          <Button disabled={pending} onClick={() => void change(null)} type="button" variant="ghost">
            {t("Remove")}
          </Button>
        )}
      </div>
      {error === null ? null : <p className="as-appearance__error" role="alert">{errorMessage(error)}</p>}
    </div>
  );
}
