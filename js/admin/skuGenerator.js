const COLOR_CODES = Object.freeze({
  black: 'BLK',
  white: 'WHT',
  red: 'RED',
  blue: 'BLU',
  navy: 'NVY',
  green: 'GRN',
  grey: 'GRY',
  gray: 'GRY',
  olive: 'OLV',
  brown: 'BRN',
  cream: 'CRM',
  beige: 'BGE',
  burgundy: 'BRG',
  wine: 'WNE',
  pink: 'PNK',
  purple: 'PUR',
  orange: 'ORG',
  yellow: 'YLW',
  light: 'LGT',
  dark: 'DRK',
  charcoal: 'CHR',
  teal: 'TEA',
  cyan: 'CYN',
  magenta: 'MAG',
  gold: 'GLD',
  silver: 'SLV',
  tan: 'TAN',
  ivory: 'IVR',
});

function tokens(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/[a-z0-9]+/gi)
    ?.map((token) => token.toUpperCase()) ?? [];
}

export function normalizeSkuForComparison(value) {
  return String(value ?? '').trim().toUpperCase();
}

export function abbreviateProductName(value) {
  const parts = tokens(value);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0].slice(0, 3);

  const consonants = parts[0].replace(/[AEIOU]/g, '');
  const prefix = consonants.length >= 2 ? consonants.slice(0, 2) : parts[0].slice(0, 2);
  const remainder = parts.slice(1).map((part) => /^\d+$/.test(part) ? part : part[0]).join('');
  return remainder ? `${prefix}-${remainder}` : prefix;
}

export function abbreviateColor(value) {
  return tokens(value)
    .map((part) => COLOR_CODES[part.toLowerCase()] ?? part.slice(0, 3))
    .join('-');
}

export function abbreviateSize(value) {
  const parts = tokens(value);
  if (!parts.length) return '';
  const normalized = parts.join(' ');
  if (normalized === 'ONE SIZE' || normalized === 'ONESIZE' || normalized === 'FREE SIZE') return 'OS';
  if (normalized === 'ADJUSTABLE') return 'ADJ';
  return parts.join('');
}

export function generateVariantSku(productName, color, size) {
  return [abbreviateProductName(productName), abbreviateColor(color), abbreviateSize(size)]
    .filter(Boolean)
    .join('-')
    .slice(0, 80)
    .replace(/-+$/, '');
}

export function uniqueVariantSku(baseSku, usedSkus) {
  const base = String(baseSku ?? '').trim().toUpperCase();
  if (!base) return '';
  const used = new Set([...(usedSkus ?? [])].map(normalizeSkuForComparison));
  if (!used.has(base)) return base;

  let suffix = 2;
  const withSuffix = (number) => `${base.slice(0, 80 - String(number).length - 1).replace(/-+$/, '')}-${number}`;
  while (used.has(withSuffix(suffix))) suffix += 1;
  return withSuffix(suffix);
}

export function isGeneratedVariantSku(sku, productName, color, size) {
  const value = normalizeSkuForComparison(sku);
  const base = generateVariantSku(productName, color, size);
  if (!value || !base) return false;
  if (value === base) return true;
  if (!value.startsWith(`${base}-`)) return false;
  const suffix = value.slice(base.length + 1);
  return /^\d+$/.test(suffix) && Number(suffix) >= 2;
}
