import './main.js';
import { getCategories, getProducts } from './services/productService.js';
import { productCardMarkup } from './components/productCard.js';
import { escapeHtml } from './utils/escapeHtml.js';

const searchInput = document.querySelector('#product-search');
const categorySelect = document.querySelector('#category-filter');
const sizeOptions = document.querySelector('#size-options');
const colorOptions = document.querySelector('#color-options');
const sortSelect = document.querySelector('#sort-products');
const productGrid = document.querySelector('#product-grid');
const productCount = document.querySelector('#results-title');
const emptyState = document.querySelector('#empty-results');
const clearButtons = [document.querySelector('#clear-filters'), document.querySelector('#empty-clear')];

function showLoadError(error) {
  productCount.textContent = 'Collection unavailable';
  productGrid.hidden = false;
  emptyState.hidden = true;
  productGrid.innerHTML = `<p class="page-loading" role="alert">${escapeHtml(error.message || 'The collection could not be loaded. Please try again.')}</p>`;
}

async function initializeShop() {
  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  const categoryNameById = new Map(categories.map((category) => [category.id, category.name]));
  const initialQuery = new URLSearchParams(window.location.search);
  const filters = {
    search: initialQuery.get('search') ?? '',
    category: initialQuery.get('collection') ?? '',
    sizes: new Set(),
    colors: new Set(),
    sort: ['featured', 'newest', 'price-low', 'price-high'].includes(initialQuery.get('sort')) ? initialQuery.get('sort') : 'featured',
  };

  const allSizes = [...new Set(products.flatMap((product) => product.variants.map((variant) => variant.size)))];
  const sizeOrder = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
  allSizes.sort((first, second) => {
    const firstIndex = sizeOrder.indexOf(first);
    const secondIndex = sizeOrder.indexOf(second);
    return (firstIndex < 0 ? sizeOrder.length : firstIndex) - (secondIndex < 0 ? sizeOrder.length : secondIndex);
  });
  const allColors = [...new Map(products.flatMap((product) => product.variants).map((variant) => [variant.color, variant])).values()];

  function renderFilterOptions(container, options, group, className = '') {
    container.innerHTML = options.map((option, index) => {
      const value = typeof option === 'string' ? option : option.value;
      const label = typeof option === 'string' ? option : option.label;
      const swatch = typeof option === 'string' ? '' : `<span class="filter-swatch" style="--swatch:${escapeHtml(option.colorHex)}" aria-hidden="true"></span>`;
      const id = `${group}-filter-${index}`;
      return `<span class="filter-option ${className}"><input type="checkbox" id="${id}" name="${group}" value="${escapeHtml(value)}"><label for="${id}">${swatch}${escapeHtml(label)}</label></span>`;
    }).join('');
  }

  function populateFilters() {
    categorySelect.insertAdjacentHTML('beforeend', categories.map((category) => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>`).join(''));
    categorySelect.value = categories.some((category) => category.id === filters.category) ? filters.category : '';
    filters.category = categorySelect.value;
    renderFilterOptions(sizeOptions, allSizes, 'size');
    renderFilterOptions(colorOptions, allColors.map((variant) => ({ value: variant.color, label: variant.color, colorHex: variant.colorHex })), 'color', 'filter-option-color');
    searchInput.value = filters.search;
    sortSelect.value = filters.sort;
  }

  function hasAvailableVariant(product) {
    if (!filters.sizes.size && !filters.colors.size) return true;
    return product.variants.some((variant) => variant.stock > 0
      && (!filters.sizes.size || filters.sizes.has(variant.size))
      && (!filters.colors.size || filters.colors.has(variant.color)));
  }

  function getVisibleProducts() {
    const query = filters.search.trim().toLocaleLowerCase();
    const visible = products.filter((product) => {
      const categoryName = product.categoryName ?? categoryNameById.get(product.category) ?? '';
      const matchesQuery = !query || `${product.name} ${product.description} ${categoryName}`.toLocaleLowerCase().includes(query);
      return matchesQuery
        && (!filters.category || product.category === filters.category)
        && hasAvailableVariant(product);
    });

    return visible.sort((first, second) => {
      if (filters.sort === 'newest') return new Date(second.createdAt) - new Date(first.createdAt);
      if (filters.sort === 'price-low') return first.price - second.price;
      if (filters.sort === 'price-high') return second.price - first.price;
      return Number(second.featured) - Number(first.featured) || new Date(second.createdAt) - new Date(first.createdAt);
    });
  }

  function renderProducts() {
    const visibleProducts = getVisibleProducts();
    productCount.textContent = `${visibleProducts.length} ${visibleProducts.length === 1 ? 'piece' : 'pieces'}`;
    productGrid.innerHTML = visibleProducts.map(productCardMarkup).join('');
    emptyState.hidden = visibleProducts.length > 0;
    productGrid.hidden = visibleProducts.length === 0;
  }

  function resetFilters() {
    filters.search = '';
    filters.category = '';
    filters.sizes.clear();
    filters.colors.clear();
    filters.sort = 'featured';
    searchInput.value = '';
    categorySelect.value = '';
    sortSelect.value = 'featured';
    sizeOptions.querySelectorAll('input').forEach((input) => { input.checked = false; });
    colorOptions.querySelectorAll('input').forEach((input) => { input.checked = false; });
    renderProducts();
    searchInput.focus();
  }

  populateFilters();
  renderProducts();
  searchInput.addEventListener('input', () => { filters.search = searchInput.value; renderProducts(); });
  categorySelect.addEventListener('change', () => { filters.category = categorySelect.value; renderProducts(); });
  sortSelect.addEventListener('change', () => { filters.sort = sortSelect.value; renderProducts(); });
  sizeOptions.addEventListener('change', (event) => {
    if (!event.target.matches('input[name="size"]')) return;
    event.target.checked ? filters.sizes.add(event.target.value) : filters.sizes.delete(event.target.value);
    renderProducts();
  });
  colorOptions.addEventListener('change', (event) => {
    if (!event.target.matches('input[name="color"]')) return;
    event.target.checked ? filters.colors.add(event.target.value) : filters.colors.delete(event.target.value);
    renderProducts();
  });
  clearButtons.forEach((button) => button.addEventListener('click', resetFilters));
}

initializeShop().catch(showLoadError);
