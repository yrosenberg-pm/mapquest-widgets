# MapQuest Widgets

A Next.js-based collection of embeddable widgets.

## Live Traffic Widget

MapQuest API usage is server-side only (`MAPQUEST_API_KEY` on the host). The optional helper at `public/widgets/traffic.js` iframes the gallery traffic demo at `/{traffic}` — it does **not** accept a customer API key.

## Mapillary Street View showcase (demo widget)

Internal sales/marketing embed that combines **MapQuest** (map, autosuggest, geocoding) with **Mapillary** street view (`mapillary-js`).

- **Demo page:** [http://localhost:3000/streetview-showcase](http://localhost:3000/streetview-showcase) (optional: `?darkMode=1&accentColor=...`)
- **Component:** `MapillaryStreetViewShowcase` from `@/components/widgets` (see `MapillaryStreetViewShowcase.tsx`)

**Environment variables**

| Variable | Purpose |
|----------|---------|
| `MAPQUEST_API_KEY` | Server-only MapQuest key for `/api/mapquest`, map proxy, static maps |
| `ALLOWED_ORIGINS` | Comma-separated origins allowed to call MapQuest API routes |
| `NEXT_PUBLIC_MAPILLARY_ACCESS_TOKEN` | Mapillary Graph API + `mapillary-js` viewer in the **browser** |

`NEXT_PUBLIC_MAPQUEST_API_KEY` was removed; do not set it in new deployments.

Copy `.env.example` to `.env.local` and set both. Without the Mapillary token, the right-hand panel shows a configuration message.

## Development

```bash
npm run dev
```

Open `http://localhost:3000`.
