import { formatCurrency } from '../utils/formatCurrency.js';
import { escapeHtml } from '../utils/escapeHtml.js';

export function productCardMarkup(product) {
  const image = product.images?.[0]
    ? `<img src="${escapeHtml(product.images[0])}" alt="${escapeHtml(product.name)}" loading="lazy" />`
    : '<span class="product-card-photo-fallback">Image unavailable</span>';
  const productName = escapeHtml(product.name);
  const categoryName = escapeHtml(product.categoryName ?? product.category?.replaceAll('-', ' ') ?? '');
  const href = `./product.html?id=${encodeURIComponent(product.id)}`;
  const variants = product.variants ?? [];
  const swatches = [...new Map(variants.map((variant) => [variant.color, variant])).values()]
    .map((variant) => `<span class="product-card-swatch" style="--swatch:${escapeHtml(variant.colorHex)}" title="${escapeHtml(variant.color)}"></span>`)
    .join('');
  const colors = new Set(variants.map((variant) => variant.color)).size;

  return `<article class="product-card">
    <a class="product-card-link" href="${href}" aria-label="View ${productName}">
      <span class="product-card-photo">${image}
        <span class="product-card-tag">${product.newArrival ? 'New arrival' : product.featured ? 'Sal\'s edit' : 'Discover'}</span>
        <span class="product-card-arrow" aria-hidden="true">↗</span>
      </span>
      <span class="product-card-info"><span><span class="product-card-title">${productName}</span><span class="product-card-category">${categoryName}</span></span><span class="product-card-price">${formatCurrency(product.price)}</span></span>
      <span class="product-card-swatches" aria-label="${colors} available colours">${swatches}</span>
    </a>
  </article>`;
}
