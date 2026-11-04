# Landing templates

> **Catatan arsitektur (terkunci, ADR-007):** pada deployment produksi klien, **satu klien
> memakai satu template** yang dipilih di server (domain → `templateId` dari
> konfigurasi/lisensi) dan tidak dapat diganti oleh klien. Template switcher di halaman
> adalah **alat demo internal** dan tidak boleh hadir sebagai pemilih bebas di produksi.
> Lihat `../../docs/architecture.md` §8.1.

The Next.js landing app ships two interchangeable page templates for **Tauri-Expo Kit**.

| Template | URL | Inspiration |
|----------|-----|-------------|
| **Template 1** (default) | `/` (alias `/template-1` → `/`) | Current corporate / Lingkar-Juang-inspired layout |
| **Template 2** | `/template-2` | Studioix (shadcn.io studioix) section rhythm & dark studio feel — adapted for this product, not a brand clone |

A small **Template 1 | Template 2** switcher sits at the bottom-right of both pages for side-by-side comparison.

## Preview

```bash
pnpm --filter @starter/landing dev
```

Then open:

- Template 1: http://localhost:3001/
- Template 2: http://localhost:3001/template-2

Dashboard CTA mengarah ke `/login` lalu `/owner` di website yang sama (bukan localhost ERP).
Set `OWNER_DASHBOARD_PASSWORD` di Vercel untuk login owner.

## File structure

```
apps/landing/src/
  lib/
    site.ts                 # BRAND_NAME, dashboard URLs
    landing-content.ts      # Shared pillars, capabilities, FAQs, etc.
  components/
    template-switcher.tsx
    templates/
      template-1/           # Light corporate landing
        landing-page.tsx
        product-chrome.tsx
        index.ts
      template-2/           # Dark studio landing
        landing-page.tsx
        index.ts
  app/
    page.tsx                # → Template 1
    template-1/page.tsx     # redirect → /
    template-2/page.tsx     # → Template 2
```

## Template 2 ↔ Studioix pattern map

| Studioix-style section | Template 2 |
|------------------------|------------|
| Dark full-bleed hero, large type, scroll cue | Hero with brand-first `{BRAND_NAME}`, “Ship offline-first / everywhere” |
| Launchpad / showreel | Three platform pillars (web / Tauri / Expo) |
| Build Fast · Validate · Iterate | Offline-first principles |
| Trusted / impact stats | Kit-focused stats (surfaces, data model, offline) |
| Featured projects | Featured dashboard surfaces / modules |
| Services | Numbered capabilities (web, desktop, mobile, sync) |
| Process / how it works | Clone → wrap → mobile → sync workflow |
| FAQs | Product FAQ accordion |
| Contact / CTA | Dashboard login CTA |
| Multi-column footer | Nav · Product · Templates |

Copy, logos, and imagery are original to Tauri-Expo Kit — not taken from Studioix.

## Hydration notes (Template 2)

Browser-only work (Lenis, GSAP `matchMedia` / ScrollTrigger, marquee, custom cursor, reveal) runs in `useEffect` after mount so SSR HTML matches the first client paint.

If Cursor’s **embedded browser** shows a hydration attribute warning whose diff is only `- data-cursor-ref="eNN"` vs `+ ActualText`, that is Cursor tooling injecting attributes into the live DOM — **not** an app SSR/client content mismatch. Verify in a normal Chrome window (or headless Chrome); there should be zero real hydration warnings.
