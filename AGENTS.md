# Sal's project instructions

## Product direction

Sal's is a single-brand luxury fashion store. Keep the customer experience editorial, spacious, accessible, responsive, and easy to navigate. Use the established palette: obsidian `#171717`, warm ivory `#F5F1EA`, soft white `#FFFFFF`, muted sand `#D9D0C4`, champagne `#B69B7D`, and secondary text `#77736D`.

## Technical rules

- Use semantic HTML, CSS, and vanilla JavaScript ES modules with Vite.
- Do not add React, JSX, or another frontend framework.
- Keep modules small and separate presentation from business logic.
- Use accessible labels, keyboard interactions, and visible focus states.
- Keep the multi-page HTML entry list in `vite.config.js` aligned with the pages in the project.
- Use page-relative paths for local HTML links, stylesheets, scripts, and imports so the project also works when served from a parent workspace folder. Root pages use `./`; pages in `admin/` use `../` to reach the root assets.
- Do not invent Supabase credentials, contact details, a WhatsApp number, or operational policies.
- Never expose a Supabase service-role key in browser code.
- Treat any Phase 1 imagery and sample content as temporary until the owner supplies approved assets and copy.
- Do not claim authentication, ordering, inventory, or newsletter persistence works until it is implemented and connected to its real service.

## Delivery

- Run `npm run build` after implementation changes when requested.
- Keep later phases within the existing vanilla-JS architecture and preserve useful work.
