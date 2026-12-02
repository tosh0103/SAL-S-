import { getCartCount } from './services/cartService.js';
import { getCategories, getHomepageNewArrivals, getProducts } from './services/productService.js';
import { productCardMarkup } from './components/productCard.js';
import { escapeHtml } from './utils/escapeHtml.js';
import { isSupabaseConfigured } from './supabase.js';
import { createWhatsAppUrl, storeContactPhone, storeInstagramUrl, storeWhatsAppNumber } from './storeConfig.js';

document.documentElement.classList.add('js');

const menuButton = document.querySelector('.menu-toggle');
const primaryNavigation = document.querySelector('#primary-navigation');

function closeMenu() {
  if (!menuButton || !primaryNavigation) return;
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.setAttribute('aria-label', 'Open navigation menu');
  primaryNavigation.classList.remove('is-open');
  document.body.classList.remove('menu-open');
}

if (menuButton && primaryNavigation) {
  menuButton.addEventListener('click', () => {
    const isExpanded = menuButton.getAttribute('aria-expanded') === 'true';
    menuButton.setAttribute('aria-expanded', String(!isExpanded));
    menuButton.setAttribute('aria-label', isExpanded ? 'Open navigation menu' : 'Close navigation menu');
    primaryNavigation.classList.toggle('is-open', !isExpanded);
    document.body.classList.toggle('menu-open', !isExpanded);
  });
  primaryNavigation.addEventListener('click', (event) => {
    if (event.target.closest('a')) closeMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu();
  });
  window.addEventListener('resize', () => {
    if (window.matchMedia('(min-width: 641px)').matches) closeMenu();
  });
}

const searchToggle = document.querySelector('.search-toggle');
if (searchToggle) {
  const searchDialog = document.createElement('dialog');
  searchDialog.className = 'site-search-dialog';
  searchDialog.setAttribute('aria-labelledby', 'site-search-title');
  searchDialog.innerHTML = `<div class="site-search-dialog-inner"><div class="site-search-heading"><div><p class="eyebrow">Find your next favourite</p><h2 id="site-search-title">Search the <em>collection</em></h2></div><button class="site-search-close" type="button" aria-label="Close product search">×</button></div><form class="site-search-form" role="search"><label class="visually-hidden" for="site-search-input">Search products by name, description, category, colour, or available size</label><input id="site-search-input" type="search" autocomplete="off" placeholder="Search pieces, colour or size" /><button type="button" class="site-search-clear">Clear</button></form><div class="site-search-results" id="site-search-results" aria-live="polite"><p class="site-search-prompt">Type a product, description, category, colour, or available size.</p></div></div>`;
  document.body.append(searchDialog);

  const searchInput = searchDialog.querySelector('#site-search-input');
  const searchResults = searchDialog.querySelector('#site-search-results');
  const searchClose = searchDialog.querySelector('.site-search-close');
  const searchClear = searchDialog.querySelector('.site-search-clear');
  let productRequest = null;
  let searchTimer = 0;

  function closeSearch() {
    if (searchDialog.open) searchDialog.close();
  }

  function showSearchError(error) {
    searchResults.innerHTML = `<p class="site-search-empty" role="alert">${escapeHtml(error.message || 'Search is temporarily unavailable. Please try again.')}</p>`;
  }

  async function searchProducts() {
    const query = searchInput.value.trim().toLocaleLowerCase();
    if (!query) {
      searchResults.innerHTML = '<p class="site-search-prompt">Type a product, description, category, colour, or available size.</p>';
      return;
    }
    searchResults.innerHTML = '<p class="site-search-prompt">Searching the collection…</p>';
    try {
      productRequest ??= getProducts();
      const products = await productRequest;
      const matches = products.filter((product) => {
        const availableVariants = (product.variants ?? []).filter((variant) => variant.stock > 0);
        const variantTerms = availableVariants.flatMap((variant) => [variant.color, variant.size]).join(' ');
        return `${product.name} ${product.description} ${product.categoryName} ${variantTerms}`.toLocaleLowerCase().includes(query);
      });
      searchResults.innerHTML = matches.length
        ? `<p class="site-search-count">${matches.length} ${matches.length === 1 ? 'piece' : 'pieces'} found</p><div class="site-search-product-grid">${matches.map(productCardMarkup).join('')}</div>`
        : '<p class="site-search-empty">No active products match that search. Try another name, colour, category, or available size.</p>';
    } catch (error) {
      productRequest = null;
      showSearchError(error);
    }
  }

  searchToggle.addEventListener('click', () => {
    closeMenu();
    searchToggle.setAttribute('aria-expanded', 'true');
    document.body.classList.add('search-open');
    searchDialog.showModal();
    searchInput.focus();
  });
  searchDialog.addEventListener('close', () => {
    window.clearTimeout(searchTimer);
    document.body.classList.remove('search-open');
    searchToggle.setAttribute('aria-expanded', 'false');
    searchToggle.focus();
  });
  searchDialog.addEventListener('click', (event) => {
    if (event.target === searchDialog) closeSearch();
  });
  searchClose.addEventListener('click', closeSearch);
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    searchResults.innerHTML = '<p class="site-search-prompt">Type a product, description, category, colour, or available size.</p>';
    searchInput.focus();
  });
  searchInput.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(searchProducts, 180);
  });
  searchDialog.querySelector('.site-search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    window.clearTimeout(searchTimer);
    searchProducts();
  });
  searchResults.addEventListener('click', (event) => {
    if (event.target.closest('a.product-card-link')) closeSearch();
  });
}

const year = document.querySelector('#current-year');
if (year) year.textContent = String(new Date().getFullYear());

const whatsappInquiryMessage = "Hello Sal's Luxury! I came across your store and would love to make an enquiry. Please assist me.";
const whatsappInquiryUrl = createWhatsAppUrl(whatsappInquiryMessage);
const phoneHref = storeContactPhone
  ? `tel:${storeContactPhone.replace(/[^+0-9]/g, '')}`
  : storeWhatsAppNumber ? `tel:+${storeWhatsAppNumber}` : '';
const contactMarkup = `<div class="store-contact-links">${storeContactPhone && phoneHref ? `<a href="${escapeHtml(phoneHref)}">${escapeHtml(storeContactPhone)}</a>` : '<span class="store-contact-pending">Contact phone needs configuration</span>'}${whatsappInquiryUrl ? `<a href="${escapeHtml(whatsappInquiryUrl)}" target="_blank" rel="noopener noreferrer">Reach us on WhatsApp</a>` : '<a href="#whatsapp-number-to-be-configured" data-whatsapp-placeholder aria-disabled="true">Reach us on WhatsApp</a><span class="store-contact-pending">WhatsApp number needs configuration</span>'}${storeInstagramUrl ? `<a href="${escapeHtml(storeInstagramUrl)}" target="_blank" rel="noopener noreferrer">Sal's Luxury on Instagram</a>` : '<a href="#instagram-url-to-be-configured" data-instagram-placeholder aria-disabled="true">Sal&#39;s Luxury</a><span class="store-contact-pending">Instagram URL to be configured</span>'}</div>`;

document.querySelectorAll('.store-footer-inner > p').forEach((placeholder) => {
  const contact = document.createElement('div');
  contact.className = 'store-footer-contact';
  contact.innerHTML = `<p>Get in touch</p>${contactMarkup}`;
  placeholder.replaceWith(contact);
});
const homeContactColumn = document.querySelector('#contact .footer-column:nth-of-type(3)');
if (homeContactColumn) homeContactColumn.innerHTML = `<p class="footer-heading">Get in touch</p>${contactMarkup}`;
document.querySelectorAll('[data-whatsapp-placeholder], [data-instagram-placeholder]').forEach((link) => {
  link.addEventListener('click', (event) => {
    event.preventDefault();
    const detail = link.dataset.whatsappPlaceholder !== undefined ? 'WhatsApp number needs configuration.' : 'Instagram profile URL needs configuration.';
    const existing = link.parentElement.querySelector('.store-contact-feedback');
    if (existing) existing.textContent = detail;
    else link.insertAdjacentHTML('afterend', `<span class="store-contact-feedback">${detail}</span>`);
  });
});

async function renderHomepageCollections() {
  const collectionGrid = document.querySelector('#homepage-collections');
  if (!collectionGrid) return;
  try {
    const categories = await getCategories();
    if (!categories.length) {
      collectionGrid.innerHTML = '<p class="homepage-empty-state">Collections will appear here when the catalogue is ready.</p>';
      return;
    }
    collectionGrid.innerHTML = categories.map((category, index) => `<a class="collection-card${index === 0 ? ' collection-card-large' : ''}" href="./shop.html?collection=${encodeURIComponent(category.id)}"><span class="collection-number">${String(index + 1).padStart(2, '0')}</span>${category.image ? `<img src="${escapeHtml(category.image)}" alt="${escapeHtml(category.name)} collection" loading="lazy" />` : '<span class="collection-card-fallback" aria-hidden="true"></span>'}<span class="collection-label"><span>${escapeHtml(category.name)}</span><span aria-hidden="true">↗</span></span></a>`).join('');
  } catch (error) {
    collectionGrid.innerHTML = `<p class="homepage-empty-state" role="status">${escapeHtml(error.message || 'Collections are temporarily unavailable.')}</p>`;
  }
}

async function renderHomepageArrivals() {
  const arrivalGrid = document.querySelector('#homepage-new-arrivals');
  if (!arrivalGrid) return;
  try {
    const products = await getHomepageNewArrivals();
    arrivalGrid.innerHTML = products.length
      ? products.map((product) => productCardMarkup({ ...product, newArrival: true })).join('')
      : '<p class="homepage-empty-state">New Arrivals will appear here when active products are selected in store administration.</p>';
  } catch (error) {
    arrivalGrid.innerHTML = `<p class="homepage-empty-state" role="status">${escapeHtml(error.message || 'New Arrivals are temporarily unavailable.')}</p>`;
  }
}
renderHomepageCollections();
renderHomepageArrivals();

if (isSupabaseConfigured) {
  document.querySelectorAll('[data-catalogue-preview-note]').forEach((note) => { note.hidden = true; });
  const cartPreviewNote = document.querySelector('[data-cart-preview-note]');
  if (cartPreviewNote) {
    cartPreviewNote.innerHTML = '<span class="preview-dot" aria-hidden="true"></span> Bag · Stored in this browser; order requests are saved at checkout';
  }
}

const cartCountLabels = document.querySelectorAll('[data-cart-count]');
function updateCartCount(count = getCartCount()) {
  cartCountLabels.forEach((label) => {
    label.textContent = String(count);
    label.setAttribute('aria-label', `${count} ${count === 1 ? 'item' : 'items'} in bag`);
  });
}
updateCartCount();
window.addEventListener('sals:cart-updated', (event) => updateCartCount(event.detail?.count));
window.addEventListener('storage', (event) => {
  if (event.key?.startsWith('sals-cart-')) updateCartCount();
});

const revealElements = document.querySelectorAll('.reveal');
if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const revealObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });
  revealElements.forEach((element) => revealObserver.observe(element));
} else {
  revealElements.forEach((element) => element.classList.add('is-visible'));
}
