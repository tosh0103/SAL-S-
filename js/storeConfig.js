const environment = import.meta.env ?? {};

export function normalizeInternationalNumber(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : '';
}

export const storeWhatsAppNumber = normalizeInternationalNumber(environment.VITE_STORE_WHATSAPP_NUMBER);
export const storeContactPhone = String(environment.VITE_STORE_CONTACT_PHONE ?? '').trim();
export const storeInstagramUrl = normalizeInstagramUrl(environment.VITE_STORE_INSTAGRAM_URL);

function normalizeInstagramUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !/(^|\.)instagram\.com$/i.test(url.hostname)) return '';
    return url.toString();
  } catch {
    return '';
  }
}

export function createWhatsAppUrl(message) {
  if (!storeWhatsAppNumber) return '';
  return `https://wa.me/${storeWhatsAppNumber}?text=${encodeURIComponent(message)}`;
}
