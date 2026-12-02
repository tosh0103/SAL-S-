import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const htmlPages = [
  'index.html',
  'shop.html',
  'product.html',
  'cart.html',
  'checkout.html',
  'admin/login.html',
  'admin/dashboard.html',
  'admin/homepage.html',
  'admin/products.html',
  'admin/inventory.html',
  'admin/categories.html',
  'admin/orders.html',
  'admin/analytics.html',
  'admin/settings.html',
];

export default defineConfig({
  // Vite uses these HTML entry points in development and in the production build.
  input: htmlPages.map((page) => resolve(projectRoot, page)),
});
