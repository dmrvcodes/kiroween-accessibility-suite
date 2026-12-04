/**
 * Caption display preferences (C-6, C-11). Native select and checkbox controls; a change is
 * applied at once and focus stays on the control. Nothing is announced for a change, because
 * the control itself reports its new value.
 *
 * Panel position: Chrome and Edge decide whether the side panel opens on the left or right, and
 * an extension cannot change it, so the panel explains where that setting lives instead.
 */
import { CheckboxField, ErrorMessage, SelectField } from "@accessibility/ui";
import { useId, type ReactElement } from "react";
import {
  CAPTION_COLOUR_PAIRS,
  CAPTION_TEXT_SIZES,
  colourPairLabel,
  parseCaptionPreferences,
  type CaptionPreferences,
} from "./preferences-model";

export interface CaptionPreferencesProps {
  readonly preferences: CaptionPreferences;
  readonly onChange: (next: CaptionPreferences) => void;
  /** A load or save failure, shown in text; preferences still apply until the panel closes. */
  readonly error: string | null;
}

const SIZE_OPTIONS = CAPTION_TEXT_SIZES.map((size) => ({
  value: String(size),
  label: size === 100 ? "100% (standard)" : `${String(size)}%`,
}));
const COLOUR_OPTIONS = CAPTION_COLOUR_PAIRS.map((pair) => ({ value: pair.id, label: colourPairLabel(pair) }));

export function CaptionPreferencesPanel({ preferences, onChange, error }: CaptionPreferencesProps): ReactElement {
  const ids = useId();
  // Every value goes through the schema, so a control can never store an unsupported value.
  const change = (patch: Readonly<Record<string, unknown>>): void => {
    const parsed = parseCaptionPreferences({ ...preferences, ...patch });
    if (parsed.valid) onChange(parsed.value);
  };
  return (
    <section aria-labelledby={`${ids}-heading`} className="preferences">
      <details className="a11y-disclosure">
        <summary>
          <h2 id={`${ids}-heading`}>Caption display</h2>
        </summary>
        <div className="a11y-disclosure__body">
          <SelectField
            id={`${ids}-size`}
            label="Caption text size"
            options={SIZE_OPTIONS}
            value={String(preferences.textSize)}
            onChange={(event) => change({ textSize: Number(event.currentTarget.value) })}
          />
          <SelectField
            id={`${ids}-colours`}
            label="Caption colours"
            description="Every pair meets at least 4.5:1 text contrast."
            options={COLOUR_OPTIONS}
            value={preferences.colourPairId}
            onChange={(event) => change({ colourPairId: event.currentTarget.value })}
          />
          <CheckboxField
            id={`${ids}-motion`}
            label="Reduce motion"
            description="Turns off transitions and smooth scrolling in this panel. Your system reduced-motion setting is always honoured."
            checked={preferences.reduceMotion}
            onChange={(event) => change({ reduceMotion: event.currentTarget.checked })}
          />
          <CheckboxField
            id={`${ids}-announce`}
            label="Announce provisional captions"
            description="For screen readers. Off by default. When on, provisional text is read politely at most every 2 seconds; final captions are always read once."
            checked={preferences.announceProvisional}
            onChange={(event) => change({ announceProvisional: event.currentTarget.checked })}
          />
          <p className="hint">
            Panel position: your browser decides whether the side panel opens on the left or right. In Chrome, change it in
            Settings, Appearance, Side panel.
          </p>
        </div>
      </details>
      {/* Outside the disclosure, so a load or save failure is visible while it is closed. */}
      <ErrorMessage message={error} />
    </section>
  );
}
