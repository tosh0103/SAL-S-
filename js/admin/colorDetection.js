const COLOR_HEX_BY_NAME = Object.freeze({
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  blue: '#0000FF',
  'navy blue': '#000080',
  navy: '#000080',
  grey: '#808080',
  gray: '#808080',
  green: '#008000',
  'olive green': '#808000',
  olive: '#808000',
  brown: '#8B4513',
  cream: '#FFFDD0',
  beige: '#F5F5DC',
  burgundy: '#800020',
  wine: '#800020',
  pink: '#FFC0CB',
  purple: '#800080',
  orange: '#FFA500',
  yellow: '#FFFF00',
  'light grey': '#D3D3D3',
  'light gray': '#D3D3D3',
  'dark grey': '#A9A9A9',
  'dark gray': '#A9A9A9',
  charcoal: '#36454F',
  teal: '#008080',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  gold: '#FFD700',
  silver: '#C0C0C0',
  tan: '#D2B48C',
  ivory: '#FFFFF0',
});

export const DEFAULT_VARIANT_COLOR_HEX = '#d9d0c4';

export function normalizeColorName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function detectColorHex(value) {
  return COLOR_HEX_BY_NAME[normalizeColorName(value)] ?? null;
}

export function initialColorSelection(variant = {}) {
  const savedHex = variant.color_hex ?? variant.colorHex;
  const hex = savedHex || DEFAULT_VARIANT_COLOR_HEX;
  return {
    hex,
    mode: savedHex ? 'saved' : 'unselected',
    message: savedHex
      ? `Saved swatch: ${hex}`
      : 'Enter a recognized colour or choose a swatch.',
  };
}

export function colorSelectionFromName(name, currentHex, currentMode) {
  const detectedHex = detectColorHex(name);
  if (detectedHex) {
    return {
      hex: detectedHex,
      mode: 'automatic',
      message: `Automatic match: ${detectedHex}`,
    };
  }

  const retainedLabel = currentMode === 'manual'
    ? 'manual swatch'
    : currentMode === 'saved' ? 'saved swatch' : 'current swatch';
  return {
    hex: currentHex,
    mode: currentMode,
    message: `No automatic match; ${retainedLabel} retained (${currentHex}).`,
  };
}

export function colorSelectionFromPicker(hex) {
  return {
    hex,
    mode: 'manual',
    message: `Manual swatch: ${hex}`,
  };
}
