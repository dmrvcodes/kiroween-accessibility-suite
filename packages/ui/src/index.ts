export interface AccessibilityPreferences {
  readonly fontScale: number;
  readonly lineHeight: number;
  readonly theme: "light" | "dark" | "high-contrast";
  readonly reduceMotion: boolean;
}
