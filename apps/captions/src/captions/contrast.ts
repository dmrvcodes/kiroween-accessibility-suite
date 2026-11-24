/**
 * WCAG 2.2 contrast ratio of two sRGB colours written as `#rrggbb` (C-6). Pure.
 * https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio
 */
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

/** Minimum ratio for normal-size text (WCAG 2.2 SC 1.4.3, level AA). */
export const MIN_TEXT_CONTRAST = 4.5;

export function isHexColour(value: string): boolean {
  return HEX_COLOUR.test(value);
}

/** Relative luminance; throws `RangeError` for anything other than `#rrggbb`. */
export function relativeLuminance(hex: string): number {
  if (!isHexColour(hex)) throw new RangeError("Expected a colour in #rrggbb form.");
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Ratio from 1 to 21; symmetric in its arguments. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function meetsTextContrast(foreground: string, background: string): boolean {
  return contrastRatio(foreground, background) >= MIN_TEXT_CONTRAST;
}
