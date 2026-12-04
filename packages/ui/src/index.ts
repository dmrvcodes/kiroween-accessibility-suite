// The preference profile is a domain type owned by @accessibility/core; UI components consume it.
export type { AccessibilityPreferences, Theme } from "@accessibility/core";
export { preferencesToStyle } from "./tokens/preferences-style";
export type { PreferenceAttributes, PreferenceCustomProperties, PreferenceStyle } from "./tokens/preferences-style";
export { ErrorMessage, StatusMessage } from "./primitives/messages";
export type { ErrorMessageProps, StatusMessageProps } from "./primitives/messages";
export { buttonClassName } from "./primitives/button";
export type { ButtonClassOptions, ButtonSize, ButtonVariant } from "./primitives/button";
export { CheckboxField, NumberField, SelectField, TextField } from "./primitives/fields";
export type { CheckboxFieldProps, NumberFieldProps, SelectFieldProps, SelectOption, TextFieldProps } from "./primitives/fields";
// Styles: import "@accessibility/ui/tokens.css" and "@accessibility/ui/primitives.css".
