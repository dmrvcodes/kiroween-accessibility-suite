/**
 * Reading preferences in a native `<details>` disclosure (R-3, R-6, R-9). The summary is the
 * trigger and keeps focus; controls are native, labelled and apply on change. An invalid number
 * keeps the previous profile and shows an error linked to its field with `aria-describedby`.
 */
import { useState, type ChangeEvent, type ReactElement } from "react";
import { preferenceRanges, themes, type Theme } from "@accessibility/core";
import { CheckboxField, NumberField, SelectField, type SelectOption } from "@accessibility/ui";
import { contentWidthRange } from "./reader-preferences";
import type { ReaderPreferencesState } from "./use-reader-preferences";

const THEME_LABELS: Readonly<Record<Theme, string>> = { light: "Light", dark: "Dark", "high-contrast": "High contrast" };
const THEME_OPTIONS: readonly SelectOption[] = themes.map((theme) => ({ value: theme, label: THEME_LABELS[theme] }));

const TEXT_SIZE = { min: Math.round(preferenceRanges.fontScale.min * 100), max: Math.round(preferenceRanges.fontScale.max * 100) };
const TEXT_SIZE_ERROR = `Enter a text size from ${TEXT_SIZE.min}% to ${TEXT_SIZE.max}%.`;
const LINE_SPACING_ERROR = `Enter a line spacing from ${preferenceRanges.lineHeight.min} to ${preferenceRanges.lineHeight.max}.`;

type NumberKey = "textSize" | "lineSpacing" | "contentWidth";

export interface PreferencesPanelProps {
  readonly state: ReaderPreferencesState;
}

export function PreferencesPanel({ state }: PreferencesPanelProps): ReactElement {
  const { visual, contentWidth } = state.preferences;
  // Drafts keep what the user typed, including invalid values, while the applied profile stays valid.
  const [drafts, setDrafts] = useState<Record<NumberKey, string>>({
    textSize: String(Math.round(visual.fontScale * 100)),
    lineSpacing: String(visual.lineHeight),
    contentWidth: String(contentWidth),
  });
  const [errors, setErrors] = useState<Partial<Record<NumberKey | "theme", string>>>({});

  const setError = (key: NumberKey | "theme", message: string | null): void =>
    setErrors((previous) => {
      const next = { ...previous };
      if (message === null) delete next[key];
      else next[key] = message;
      return next;
    });

  const onNumber = (key: NumberKey, apply: (value: number) => boolean, message: string) => (event: ChangeEvent<HTMLInputElement>) => {
    const raw = event.currentTarget.value;
    setDrafts((previous) => ({ ...previous, [key]: raw }));
    // An empty or non-numeric entry (the browser reports it as "") is invalid, not zero.
    const value = raw.trim() === "" ? Number.NaN : Number(raw);
    setError(key, apply(value) ? null : message);
  };

  return (
    <details className="a11y-disclosure reader-preferences">
      <summary>Reading preferences</summary>
      <div className="a11y-disclosure__body reader-preferences__body">
        <p className="reader-preferences__note">Changes apply immediately and are saved on this device.</p>
        <div className="reader-preferences__grid">
          <NumberField
            label="Text size (%)"
            description={`From ${TEXT_SIZE.min}% to ${TEXT_SIZE.max}%. Browser zoom still applies.`}
            min={TEXT_SIZE.min}
            max={TEXT_SIZE.max}
            step={10}
            inputMode="numeric"
            value={drafts.textSize}
            error={errors.textSize ?? null}
            onChange={onNumber("textSize", (value) => state.changeVisual({ fontScale: value / 100 }).ok, TEXT_SIZE_ERROR)}
          />
          <NumberField
            label="Line spacing"
            description={`Multiple of the text size, from ${preferenceRanges.lineHeight.min} to ${preferenceRanges.lineHeight.max}.`}
            min={preferenceRanges.lineHeight.min}
            max={preferenceRanges.lineHeight.max}
            step={0.1}
            inputMode="decimal"
            value={drafts.lineSpacing}
            error={errors.lineSpacing ?? null}
            onChange={onNumber("lineSpacing", (value) => state.changeVisual({ lineHeight: value }).ok, LINE_SPACING_ERROR)}
          />
          <NumberField
            label="Maximum line length (characters)"
            description={`From ${contentWidthRange.min} to ${contentWidthRange.max} characters. Narrower screens use the full width.`}
            min={contentWidthRange.min}
            max={contentWidthRange.max}
            step={5}
            inputMode="numeric"
            value={drafts.contentWidth}
            error={errors.contentWidth ?? null}
            onChange={(event) => {
              const raw = event.currentTarget.value;
              setDrafts((previous) => ({ ...previous, contentWidth: raw }));
              const result = state.changeContentWidth(raw.trim() === "" ? Number.NaN : Number(raw));
              setError("contentWidth", result.ok ? null : result.message);
            }}
          />
          <SelectField
            label="Theme"
            options={THEME_OPTIONS}
            value={visual.theme}
            error={errors.theme ?? null}
            onChange={(event) => {
              const result = state.changeVisual({ theme: event.currentTarget.value as Theme });
              setError("theme", result.ok ? null : "Choose one of the listed themes.");
            }}
          />
          <CheckboxField
            label="Reduce motion"
            description="Reader also reduces motion when your system asks for it."
            checked={visual.reduceMotion}
            onChange={(event) => state.changeVisual({ reduceMotion: event.currentTarget.checked })}
          />
        </div>
      </div>
    </details>
  );
}
