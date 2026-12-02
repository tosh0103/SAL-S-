// Temporary catalogue for the storefront build. Replace with owner-approved products
// and Supabase-backed data before launch. Stock values below are fictional preview data.
const colorValues = {
  Black: '#242322',
  Ivory: '#eee9df',
  Sand: '#c7b7a2',
  Cocoa: '#765b4d',
  Stone: '#aaa397',
  Burgundy: '#753b43',
  Charcoal: '#4b4a48',
  Blue: '#738392',
};

function buildVariants(productId, stockByColor) {
  return Object.entries(stockByColor).flatMap(([color, sizes]) =>
    Object.entries(sizes).map(([size, stock]) => ({
      id: `${productId}-${color.toLowerCase()}-${size.toLowerCase()}`,
      color,
      colorHex: colorValues[color] ?? '#d9d0c4',
      size,
      stock,
    })),
  );
}

export const categories = [
  { id: 'ready-to-wear', name: 'Ready to wear' },
  { id: 'occasionwear', name: 'Occasionwear' },
  { id: 'essentials', name: 'Everyday forms' },
];

export const demoProducts = [
  {
    id: 'sculpted-set', name: 'The Sculpted Set', category: 'ready-to-wear', price: 78500,
    description: 'A quietly confident two-piece with soft structure and room to move. Designed to work together or find a life of their own.',
    details: ['Relaxed, tailored silhouette', 'Lightweight woven fabric', 'Model wears size M'],
    images: [
      'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=1100&q=85',
      'https://images.unsplash.com/photo-1539109136881-3be0616acf4b?auto=format&fit=crop&w=1100&q=85',
    ],
    featured: true, newArrival: true, createdAt: '2026-11-12',
    variants: buildVariants('sculpted-set', { Sand: { S: 3, M: 4, L: 0 }, Black: { S: 2, M: 3, L: 1 } }),
  },
  {
    id: 'nia-slip-dress', name: 'Nia Slip Dress', category: 'occasionwear', price: 64500,
    description: 'An easy, fluid line that makes room for the moment. Wear it simply, or make it your own with the layers you love.',
    details: ['Bias-inspired drape', 'Adjustable shoulder straps', 'Model wears size S'],
    images: [
      'https://images.unsplash.com/photo-1539008835657-9e8e9680c956?auto=format&fit=crop&w=1100&q=85',
      'https://images.unsplash.com/photo-1509631179647-0177331693ae?auto=format&fit=crop&w=1100&q=85',
    ],
    featured: true, newArrival: false, createdAt: '2026-10-22',
    variants: buildVariants('nia-slip-dress', { Cocoa: { S: 2, M: 1, L: 1 }, Black: { S: 1, M: 0, L: 2 } }),
  },
  {
    id: 'form-shirt', name: 'The Form Shirt', category: 'essentials', price: 42500,
    description: 'A familiar essential, considered from every angle. A clean collar and generous shape make it an effortless everyday layer.',
    details: ['Soft-touch cotton blend', 'Button-front closure', 'Model wears size M'],
    images: [
      'https://images.unsplash.com/photo-1485230895905-ec40ba36b9bc?auto=format&fit=crop&w=1100&q=85',
      'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=1100&q=85',
    ],
    featured: true, newArrival: true, createdAt: '2026-11-08',
    variants: buildVariants('form-shirt', { Ivory: { XS: 2, S: 5, M: 3, L: 1 }, Blue: { XS: 1, S: 0, M: 2, L: 4 } }),
  },
  {
    id: 'daybreak-trouser', name: 'Daybreak Trouser', category: 'ready-to-wear', price: 53500,
    description: 'A straight, easy leg with a little more intention. Pair with a crisp shirt or the matching soft-structure jacket.',
    details: ['High-rise waist', 'Side pockets', 'Model wears size M'],
    images: [
      'https://images.unsplash.com/photo-1525507119028-ed4c629a60a3?auto=format&fit=crop&w=1100&q=85',
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?auto=format&fit=crop&w=1100&q=85',
    ],
    featured: false, newArrival: true, createdAt: '2026-11-04',
    variants: buildVariants('daybreak-trouser', { Stone: { S: 2, M: 2, L: 3 }, Black: { S: 3, M: 2, L: 1 } }),
  },
  {
    id: 'evening-line-dress', name: 'Evening Line Dress', category: 'occasionwear', price: 92500,
    description: 'A long, uninterrupted silhouette for evenings that deserve a little more thought. Understated in detail, certain in presence.',
    details: ['Floor-length silhouette', 'Softly structured bodice', 'Model wears size S'],
    images: [
      'https://images.unsplash.com/photo-1509631179647-0177331693ae?auto=format&fit=crop&w=1100&q=85',
      'https://images.unsplash.com/photo-1539008835657-9e8e9680c956?auto=format&fit=crop&w=1100&q=85',
    ],
    featured: false, newArrival: false, createdAt: '2026-10-10',
    variants: buildVariants('evening-line-dress', { Burgundy: { S: 1, M: 2, L: 0 }, Black: { S: 1, M: 3, L: 2 } }),
  },
  {
    id: 'soft-structure-blazer', name: 'Soft Structure Blazer', category: 'ready-to-wear', price: 89500,
    description: 'Tailoring with the edges softened. A versatile layer that brings shape without asking you to stand still.',
    details: ['Easy single-button front', 'Fully lined', 'Model wears size M'],
    images: [
      'https://images.unsplash.com/photo-1762605135012-56a59a059e60?auto=format&fit=crop&w=1100&q=85',
      'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=1100&q=85',
    ],
    featured: true, newArrival: false, createdAt: '2026-09-18',
    variants: buildVariants('soft-structure-blazer', { Sand: { S: 3, M: 2, L: 1 }, Charcoal: { S: 2, M: 1, L: 0 } }),
  },
  {
    id: 'everyday-wrap-top', name: 'Everyday Wrap Top', category: 'essentials', price: 38500,
    description: 'A soft wrap that finds its own shape. Layer it, tie it, or let it stand alone on slower mornings.',
    details: ['Wrap tie at waist', 'Soft stretch fabric', 'Model wears size S'],
    images: [
      'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=1100&q=85',
      'https://images.unsplash.com/photo-1525507119028-ed4c629a60a3?auto=format&fit=crop&w=1100&q=85',
    ],
    featured: false, newArrival: true, createdAt: '2026-11-01',
    variants: buildVariants('everyday-wrap-top', { Ivory: { S: 4, M: 3, L: 2 }, Cocoa: { S: 0, M: 2, L: 1 } }),
  },
  {
    id: 'column-skirt', name: 'The Column Skirt', category: 'ready-to-wear', price: 49500,
    description: 'A long, clean line with just enough ease. An everyday piece that knows when to step forward.',
    details: ['Pull-on waistband', 'Back slit for movement', 'Model wears size S'],
    images: [
      'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?auto=format&fit=crop&w=1100&q=85',
      'https://images.unsplash.com/photo-1539109136881-3be0616acf4b?auto=format&fit=crop&w=1100&q=85',
    ],
    featured: false, newArrival: false, createdAt: '2026-08-26',
    variants: buildVariants('column-skirt', { Black: { S: 1, M: 3, L: 2 }, Ivory: { S: 0, M: 1, L: 3 } }),
  },
];

export const isDemoCatalogue = true;
