import './main.js';
import { getProductById, getRelatedProducts } from './services/productService.js';
import { addToCart } from './services/cartService.js';
import { productCardMarkup } from './components/productCard.js';
import { formatCurrency } from './utils/formatCurrency.js';
import { escapeHtml } from './utils/escapeHtml.js';

const productId = new URLSearchParams(window.location.search).get('id');
const detailRoot = document.querySelector('#product-detail');
const relatedSection = document.querySelector('#related-section');
const relatedProducts = document.querySelector('#related-products');

async function initializeProduct() {
  const product = await getProductById(productId);

if (!product) {
  detailRoot.innerHTML = `<section class="product-not-found"><p class="eyebrow">The collection</p><h1>That piece isn't here.</h1><p>Choose a piece from the collection to see its details.</p><a class="button button-dark" href="./shop.html">Explore the collection <span aria-hidden="true">↗</span></a></section>`;
} else {
  let selectedImageIndex = 0;
  let selectedColor = product.variants.find((variant) => variant.stock > 0)?.color ?? product.variants[0]?.color;
  let selectedSize = product.variants.find((variant) => variant.color === selectedColor && variant.stock > 0)?.size;

  const colorChoices = [...new Map(product.variants.map((variant) => [variant.color, variant])).values()];
  const sizeChoices = [...new Set(product.variants.map((variant) => variant.size))];

  function variantForSelection() {
    return product.variants.find((variant) => variant.color === selectedColor && variant.size === selectedSize) ?? null;
  }

  function galleryMarkup() {
    return `<div class="product-gallery">
      <div class="product-gallery-main"><img id="product-main-image" src="${escapeHtml(product.images[0])}" alt="${escapeHtml(product.name)}" fetchpriority="high" /></div>
      <div class="gallery-thumbnails" aria-label="More product images">${product.images.map((image, index) => `<button class="gallery-thumbnail" type="button" data-gallery-image="${index}" aria-label="View image ${index + 1}" aria-pressed="${index === 0}"><img src="${escapeHtml(image)}" alt="" loading="lazy" /></button>`).join('')}</div>
    </div>`;
  }

  function productMarkup() {
    return `${galleryMarkup()}
      <section class="product-information" aria-labelledby="product-title">
        <p class="product-category">${escapeHtml(product.categoryName ?? product.category.replaceAll('-', ' '))}</p>
        <h1 class="product-title" id="product-title">${escapeHtml(product.name)}</h1>
        <p class="product-price">${formatCurrency(product.price)}</p>
        <p class="product-description">${escapeHtml(product.description)}</p>
        <form id="add-to-bag-form">
          <fieldset class="variant-group"><legend>Colour <span id="selected-color-name"></span></legend><div class="variant-colors" id="product-colors">${colorChoices.map((variant) => {
            const isAvailable = product.variants.some((choice) => choice.color === variant.color && choice.stock > 0);
            return `<button class="color-choice" type="button" data-color="${escapeHtml(variant.color)}" aria-pressed="${variant.color === selectedColor}" aria-label="${escapeHtml(variant.color)}${isAvailable ? '' : ', sold out'}"${isAvailable ? '' : ' disabled'}><span class="color-swatch" style="--swatch:${escapeHtml(variant.colorHex)}" aria-hidden="true"></span>${escapeHtml(variant.color)}</button>`;
          }).join('')}</div></fieldset>
          <fieldset class="variant-group"><legend>Size <span id="selected-size-name"></span></legend><div class="variant-sizes" id="product-sizes">${sizeChoices.map((size) => `<button class="size-choice" type="button" data-size="${escapeHtml(size)}">${escapeHtml(size)}</button>`).join('')}</div><p class="stock-message" id="stock-message" aria-live="polite"></p></fieldset>
          <div class="purchase-row"><div class="quantity-control"><button type="button" data-quantity="decrease" aria-label="Decrease quantity">−</button><label class="visually-hidden" for="product-quantity">Quantity</label><input id="product-quantity" type="number" min="1" value="1" inputmode="numeric" /><button type="button" data-quantity="increase" aria-label="Increase quantity">+</button></div><button class="button button-dark add-to-bag" type="submit" id="add-to-bag">Add to bag <span aria-hidden="true">↗</span></button></div>
          <p class="product-feedback" id="product-feedback" role="status" aria-live="polite"></p>
        </form>
        <details class="product-details-list"><summary>Details and fit</summary><ul>${product.details.map((detail) => `<li>${escapeHtml(detail)}</li>`).join('')}</ul></details>
      </section>`;
  }

  function updateVariantControls() {
    const variant = variantForSelection();
    document.querySelector('#selected-color-name').textContent = selectedColor ?? '';
    document.querySelector('#selected-size-name').textContent = selectedSize ? `Selected: ${selectedSize}` : '';
    document.querySelectorAll('[data-color]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.color === selectedColor)));
    document.querySelectorAll('[data-size]').forEach((button) => {
      const sizeVariant = product.variants.find((choice) => choice.color === selectedColor && choice.size === button.dataset.size);
      button.disabled = !sizeVariant || sizeVariant.stock < 1;
      button.setAttribute('aria-pressed', String(button.dataset.size === selectedSize));
      button.setAttribute('aria-label', `${button.dataset.size}${button.disabled ? ', unavailable in this colour' : ''}`);
    });

    const stockMessage = document.querySelector('#stock-message');
    const quantityInput = document.querySelector('#product-quantity');
    const addButton = document.querySelector('#add-to-bag');
    if (!variant || variant.stock < 1) {
      stockMessage.textContent = 'Choose an available size to continue.';
      stockMessage.classList.remove('is-low');
      quantityInput.max = '1';
      quantityInput.value = '1';
      addButton.disabled = true;
    } else {
      stockMessage.textContent = variant.stock <= 2 ? `Only ${variant.stock} left.` : 'Available now.';
      stockMessage.classList.toggle('is-low', variant.stock <= 2);
      quantityInput.max = String(variant.stock);
      quantityInput.value = String(Math.min(Number(quantityInput.value) || 1, variant.stock));
      addButton.disabled = false;
    }
  }

  detailRoot.innerHTML = productMarkup();
  document.title = `${product.name} — Sal's`;
  document.querySelector('#breadcrumb-product').textContent = product.name;

  detailRoot.addEventListener('click', (event) => {
    const colorButton = event.target.closest('[data-color]');
    const sizeButton = event.target.closest('[data-size]');
    const quantityButton = event.target.closest('[data-quantity]');
    const galleryButton = event.target.closest('[data-gallery-image]');

    if (colorButton && !colorButton.disabled) {
      selectedColor = colorButton.dataset.color;
      selectedSize = product.variants.find((variant) => variant.color === selectedColor && variant.stock > 0)?.size;
      updateVariantControls();
    }
    if (sizeButton && !sizeButton.disabled) {
      selectedSize = sizeButton.dataset.size;
      updateVariantControls();
    }
    if (quantityButton) {
      const input = document.querySelector('#product-quantity');
      const variant = variantForSelection();
      const increment = quantityButton.dataset.quantity === 'increase' ? 1 : -1;
      input.value = String(Math.max(1, Math.min(variant?.stock ?? 1, (Number(input.value) || 1) + increment)));
    }
    if (galleryButton) {
      selectedImageIndex = Number(galleryButton.dataset.galleryImage);
      const mainImage = document.querySelector('#product-main-image');
      mainImage.src = product.images[selectedImageIndex];
      mainImage.alt = `${product.name}, image ${selectedImageIndex + 1}`;
      document.querySelectorAll('[data-gallery-image]').forEach((button) => button.setAttribute('aria-pressed', String(button === galleryButton)));
    }
  });

  document.querySelector('#product-quantity').addEventListener('change', (event) => {
    const variant = variantForSelection();
    const amount = Number.parseInt(event.target.value, 10) || 1;
    event.target.value = String(Math.max(1, Math.min(variant?.stock ?? 1, amount)));
  });

  document.querySelector('#add-to-bag-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const variant = variantForSelection();
    if (!variant || variant.stock < 1) return;
    const quantity = Number.parseInt(document.querySelector('#product-quantity').value, 10) || 1;
    const feedback = document.querySelector('#product-feedback');
    feedback.textContent = 'Adding to your bag…';
    try {
      const result = await addToCart(product.id, variant.id, quantity);
      feedback.textContent = result.ok
        ? `Added ${result.addedQuantity} ${result.addedQuantity === 1 ? 'piece' : 'pieces'} to your bag.`
        : result.message;
    } catch (error) {
      feedback.textContent = error.message || 'The item could not be added. Please try again.';
    }
  });

  updateVariantControls();
  const related = await getRelatedProducts(product.id, product.category);
  if (related.length) {
    relatedProducts.innerHTML = related.map(productCardMarkup).join('');
    relatedSection.hidden = false;
  }
}
}

initializeProduct().catch((error) => {
  detailRoot.innerHTML = `<section class="product-not-found"><p class="eyebrow">The collection</p><h1>This piece is unavailable.</h1><p>${escapeHtml(error.message || 'The collection could not be loaded. Please try again.')}</p><a class="button button-dark" href="./shop.html">Return to the collection</a></section>`;
});
