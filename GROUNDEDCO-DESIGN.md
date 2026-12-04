# Grounded Co. — Visual Design Analysis

Reference: https://thegrounded.co.in/ (homepage only)
Purpose: a visual reference for EV Spot. This document describes design patterns and values. It does not reuse the site's branding, photography, copy, product names or assets.

## How this was gathered

- **Source:** the server HTML, its two CSS bundles (Tailwind v4 utility output plus a theme block with CSS custom properties), and the rendered DOM from headless Google Chrome.
- **Screenshots:** headless Chrome at 1440×900 (desktop fold), 390×844 (mobile fold) and 1440×4000 (tall capture of the desktop page).
- **Not verified:** other pages, hover and focus states, scroll-triggered animation, the mobile page below the fold, and computed styles from DevTools. Anything in those areas is marked as an inference.

Labels used below:
- **[Observed]**: taken from the CSS, DOM or screenshots.
- **[Inferred]**: deduced from observed patterns, not measured.
- **[Recommendation]**: my design advice for EV Spot.

---

## 1. Design philosophy

**[Observed]** The homepage is a single full-viewport hero: a top-down photograph of a rug with a very large uppercase wordmark over it, a short line of copy, two calls to action, and a small "scroll" cue. Below it the page moves through a cream product section, then a dark green rounded panel, then a footer on cream. The visual vocabulary is earthy and textile-led: natural light, muted greens and creams, a rug and wood as the main props.

**[Inferred]** What makes it feel premium and calm:
- Few colours, all tinted toward a natural palette, with no pure black or pure white in the main surfaces.
- One very large display typeface doing most of the emotional work, with everything else kept small and quiet.
- Generous vertical breathing room between sections.
- Photography carries the mood, so the interface itself stays out of the way.
- Rounded forms (pill navigation, large-radius panels) make the layout feel soft rather than technical.

**[Recommendation]** For EV Spot, borrow the restraint, not the look. EV Spot is a utility product (finding and booking chargers), so the calm should come from clarity and quiet surfaces, not from earthy photography.

---

## 2. Colour palette

### Observed brand tokens (from the theme block)

| Token | Value | Observed use |
|---|---|---|
| `forest` | `#01472e` | Dark green. Hero nav pill, dark rounded section, text on the cream button, footer border tints. |
| `cream` | `#fefae0` | Warm off-white. Main headline colour on the hero, section background, footer background. |
| `wool-white` | `#f7f3ec` | Warm light neutral (theme token; use not confirmed on screen). |
| `sage` | `#ccd5ae` | Pale green. Primary button fill on the hero. |
| `olive` | `#e9edc9` | Pale yellow-green (theme token; use not confirmed on screen). |
| `muted-earth` | `#7d5a3c` | Brown (theme token; use not confirmed on screen). |
| `deep-obsidian` | `#1a1714` | Warm near-black (theme token; use not confirmed on screen). |

### Observed translucent variants

- Forest at low opacity is used for hairline borders and footer dividers (`forest/10`).
- Cream at 15–100% opacity is used for the nav border, the hero paragraph and secondary text on dark backgrounds.
- The nav pill sits on `forest` at 90% opacity with a background blur.
- Shadows are tinted with forest (`rgba(1, 71, 46, …)`), not neutral grey.

### Observed utility colours

The theme also defines a full grey scale, green/red/amber/blue/purple/teal ramps, and a "NEW" badge in a red close to `#fb2c36` / `#e40014`. These appear to be general UI palette tokens. Only the badge's use was seen on screen.

### Not verified

- The exact rendered background of the hero overlay (it is a photograph with a darkening layer; I did not measure the overlay opacity).
- Whether the grey scale is used anywhere visible.

**[Recommendation]** Keep the principle that surfaces are tinted, not neutral. For EV Spot, a warm-cool neutral family and one deep brand green would fit. Do not copy `forest` or `cream` values directly.

---

## 3. Typography system

### Families (observed)

| Role | Family | Evidence |
|---|---|---|
| Display / wordmark / section headings | **Anton** | `font-display` class on every large heading; `--font-display: var(--font-anton), "Anton", sans-serif`. |
| Body and UI | **Heebo** (serif variable name, sans fallback) and **Geist** appear in the CSS. **Which one renders for body text was not confirmed.** | `--font-sans` and `--font-serif` both resolve to variables that load Heebo/Geist. |
| Malayalam script | **Hind Siliguri** | Loaded for the regional-language headings. |
| Monospace | System monospace stack | Defined but not seen in use. |

### Scale (observed classes)

- **Hero wordmark:** the largest type on the page. It is sized in viewport units: about `15vw` on mobile and `18vw` at small breakpoints, falling back to `9rem` at medium sizes. Line-height `0.8`, tracking `tighter`, uppercase.
- **Section display headings:** `text-4xl` (2.25rem) with `tracking-tighter`, `leading-none`, uppercase. Some headings use `text-5xl` to `text-6xl` at medium breakpoints.
- **Eyebrow / label text:** `text-xs` with very wide tracking (`tracking-[0.25em]` and `0.12em`), uppercase. Used above the hero wordmark and on button labels.
- **Body copy:** `text-base` to `text-lg`, `leading-relaxed` (1.625).
- **Small UI:** `text-sm` for navigation labels and secondary text.

### Weights (observed)

- Display face: normal weight only (Anton is a single heavy weight by design).
- Body and buttons: medium to bold, uppercase on buttons.

### Hierarchy (observed)

The hierarchy is extreme. A huge condensed display word sits on top of a tiny, widely tracked eyebrow and a soft mid-size paragraph. The contrast in scale is the main device, not a range of mid-sized headings.

**[Recommendation]** Use one display face sparingly for page titles and hero moments. Keep the eyebrow-plus-display pattern for landing pages only. For a dashboard-style app like EV Spot, reserve the largest scale for the one hero heading on the home screen.

---

## 4. Spacing system

### Observed

- Sections use `py-16` on small screens and `py-24` from the `sm` breakpoint up. The dark rounded panel uses `py-24`.
- Horizontal gutters: `px-4` on the dark panel's outer margin, `px-6` on the footer, `px-8` and `px-12` on larger containers.
- Gaps between nav items: `gap-4` (1rem) on desktop, `gap-x-6` (1.5rem) between items in the mobile flow.
- Tailwind's spacing base is `0.25rem`, so the observed steps are multiples of 4px.
- Hero content is centred vertically with `items-center justify-center`, inside `100svh` (with a `600px` minimum height).

### Not verified

- Exact padding inside buttons and cards (only the classes were visible, not computed values).

**[Recommendation]** Use a 4px base with these steps: 4, 8, 12, 16, 24, 32, 48, 64, 96. Section padding of 64px on mobile and 96px on desktop matches the observed rhythm without copying it.

---

## 5. Layout principles

**[Observed]**
- The hero is full-height and centred, with a single column of content.
- Product sections use a grid that drops from 3 columns, to 2, to 1 as the viewport narrows (`grid-cols-3`, `grid-cols-2`, `grid-cols-1`).
- Max content widths are `max-w-5xl` to `max-w-6xl` for text and grids, with `max-w-lg` to `max-w-xl` for paragraphs.
- Images use `aspect-[4/3]` and `aspect-square` with `object-cover` (34 images, all `object-cover`).
- Sections are separated by background colour change (grass photograph → cream → dark green panel → cream footer), not by dividing lines.
- The dark green section is inset from the viewport edge (`mx-4`) and rounded at a very large radius (`rounded-[5rem]`). The effect is a floating panel rather than a full-bleed band.

**[Inferred]** Alignment is centred in the hero and left or grid-aligned in product areas. Text blocks are kept narrow so line lengths stay comfortable.

**[Recommendation]** Use section-level background colour changes to separate content, which reads more calmly than heavy borders. Keep inset rounded panels for emphasis (a single callout per page at most).

---

## 6. Header, navigation and footer

### Navigation (observed)

- **Desktop:** a floating pill centred at the top. About 64px tall, fully rounded, dark green at 90% opacity with a background blur, a thin cream border at 15% opacity, and a tinted shadow. It holds two icon-plus-label items (one active).
- **Mobile:** the same pill, made more compact, with the labels still visible and a "NEW" badge in the corner of one item.
- The pill stays at the top of the hero. Whether it stays fixed during scroll was not verified.
- The active item is a filled cream circle with a dark icon. Inactive items have no fill.
- Navigation labels are small uppercase text with wide tracking.

### Footer (observed)

- Cream background, a 1px top border in forest at 10% opacity, vertical padding `py-8`, horizontal `px-6`.

**[Recommendation]** For EV Spot, a floating or sticky navigation pill is a good match for a map-and-booking product, because it keeps the map visible. Keep the active state as a filled circle with the label, and make sure the mobile version keeps the labels so the meaning is clear.

---

## 7. Buttons, cards, borders, shadows and radii

### Buttons (observed)

- **Primary:** `sage` fill, dark green text, uppercase, wide tracking, small arrow icon after the label. Corners are square-ish (no radius class seen on this button).
- **Secondary (outlined):** a 1px cream border on a transparent background, uppercase, white text, square corners.
- **Pill:** the navigation items use `rounded-full`.
- Hover and focus styles were not verified. The CSS contains scale-up values of 105% and 110% and focus rings in forest at 30–40% opacity, which suggests hover scale and a tinted focus ring.

### Radii (observed)

- Theme base radius: `0.625rem` (10px), scaled to `md` at 0.8×.
- Large panels: `rounded-[2rem]`, `rounded-[2.5rem]` (used on 39 elements), and `rounded-[3rem]` / `rounded-[5rem]` for the single dark section.
- Pills and avatars: `rounded-full`.
- The buttons on the hero are sharp-cornered. The contrast is intentional: sharp buttons, very round containers.

### Borders (observed)

- Hairlines at 1px, mostly in cream or forest at low opacity.
- No heavy borders.

### Shadows (observed)

- `shadow-2xl` on large panels (37 uses).
- Custom tinted shadows on the nav pill: forest-tinted, large blur, negative spread, so they read as a soft glow rather than a grey box shadow.
- Small `shadow-sm` on a few elements.

**[Recommendation]** Use a clear radius scale: small controls at 8–10px, cards at 16–20px, pills fully rounded. Keep shadows tinted to the brand colour. For EV Spot, use one or two radius values across the app so the product feels consistent.

---

## 8. Image presentation, cropping and aspect ratios

**[Observed]**
- All 34 images use `object-cover`, so they fill their frame and crop rather than letterbox.
- Product tiles use `aspect-[4/3]` (5 uses) and `aspect-square` (2 uses).
- Hero photography is a top-down view, full-bleed, with a darkening overlay so the cream wordmark reads clearly.
- Photography is warm, natural, and mostly unposed. Subject and props sit in the lower-centre of the frame, leaving room for the headline above.

**[Inferred]** Images are the main emotional element, and text is placed over them only when there is a clear dark or uniform area.

**[Recommendation]** For EV Spot, use station photos or map-based imagery with a consistent aspect ratio (for example 4:3 for station cards). Always add a gradient or overlay before placing text on a photo.

---

## 9. Section transitions and visual hierarchy

**[Observed]**
- Hard edges between sections, with a change of background colour. No wave dividers or diagonal cuts were seen.
- The hero's large wordmark creates the main focal point. Everything after it is secondary.
- The dark rounded panel is the one deliberate contrast moment in the middle of the page.

**[Recommendation]** Use background colour changes as the section separator. Limit the dark, rounded "feature" block to one per page.

---

## 10. Animations, hover effects and scrolling

### Observed in the CSS

- Duration tokens in use: `200ms`, `300ms` (most common, 59 uses), `500ms`, `700ms` (35 uses).
- Easing: `cubic-bezier(0.4, 0, 0.2, 1)` (the standard in-out curve), plus `ease-out` and `ease-in`.
- Scale transforms of 105% and 110%.
- Focus rings use a 2–3px ring with an offset in the cream colour.

### Not verified

- What the animations are actually attached to, whether the hero plays a reveal on load, and how the page responds to scroll. The hero photograph appeared static in both screenshots, but a reveal would not show in a single headless frame. I did not measure scroll behaviour.

**[Recommendation]** Use 200–300ms for hover and press feedback, and 500–700ms only for larger reveals. Use a standard ease-in-out curve. For EV Spot, keep motion functional: map markers, status changes and booking confirmations should animate, and decorative motion should be minimal. Respect `prefers-reduced-motion`.

---

## 11. Desktop and mobile observations

### Desktop (1440×900, observed)
- The hero fills the viewport. The wordmark is centred and very large, with the photograph visible around it.
- The navigation pill is centred at the top.
- Hero actions stack in the centre: an outlined button, then a filled button beneath it, both centred.

### Mobile (390×844, observed)
- The navigation becomes a compact pill with the labels still visible and a "NEW" badge.
- **Issue seen:** the hero text is clipped at the right edge. The paragraph and the outlined button run past the viewport, so the copy and button are cut off. The wordmark is also at the edge of the screen. This looks like a fixed-width or viewport-unit sizing problem.
- The photograph crops to a portrait frame, which works better than the landscape desktop image.

### What to take from this
- The mobile hero overflow is a warning for EV Spot: test every hero and card at 360–390px, and make sure text wraps rather than clips.
- Scale the display type by container width or with `clamp()`, not only by viewport units.

---

## 12. Elements to adapt, not copy

| Element | Why not copy | How to adapt for EV Spot |
|---|---|---|
| Full-bleed hero photography of a rug and sheep | It is the brand's own imagery and ties to a product that is not EV Spot's. | Use a map or station imagery, or a simple gradient, with a dark overlay for text. |
| The wordmark "GROUNDED" in Anton | It is the brand name and a distinctive display face. | Pick a display face for "EV Spot", or use the existing Geist family in heavy weight. |
| Earthy palette (`#01472e`, `#fefae0`, `#ccd5ae`) | It would make EV Spot look like a rug brand. | Keep the approach (tinted neutrals, one deep brand colour, one light accent), with colours chosen for charging: for example a deep teal or green for "available", amber for "busy", red for "offline". The app already has these status colours in `client/src/styles/theme.css`. |
| Copy ("a home that is perfectly grounded", product names) | Product content and wording belong to the brand. | Write EV Spot's own copy. |
| Floating green pill navigation | A good pattern, but the exact look is distinctive. | Use a similar floating or sticky bar with EV Spot's colours and labels. |
| Inset rounded dark panel (`rounded-[5rem]`) | A strong signature. Overused, it can look gimmicky. | Use a rounded card for one highlight per page, at a smaller radius (16–24px). |
| Very large display type (up to 18vw) | Works for a single brand word on a landing page. | Use a large heading only on the landing or sign-in screens. Keep app screens at normal heading sizes. |
| Mobile hero overflow | A bug, not a pattern. | Do not copy. Test widths from 360px. |

---

## 13. Principles to keep for EV Spot

1. **Warm restraint:** neutral surfaces tinted toward one brand colour, not pure white and black.
2. **One focal moment per screen:** a single large heading or hero visual, with everything else quiet.
3. **Generous spacing:** 64px section padding on mobile, 96px on desktop.
4. **Soft structure:** pill navigation and mixed radii (sharp controls, round containers), used consistently.
5. **Motion with purpose:** 200–300ms for feedback, 500–700ms for reveals, a standard ease, and reduced-motion support.
6. **Photography or map as the mood:** always pair text on imagery with an overlay.
7. **Test the edges:** check every hero and card at 360–390px wide, and make sure text wraps.

---

## 14. Adapting this to EV Spot

EV Spot already has a foundation to build on. Its `client/src/styles/theme.css` defines Geist as the sans font, a 0.875rem base radius, and light and dark token sets for surfaces, borders and status colours. The Grounded approach would adapt to it like this:

- **Typography:** keep Geist for the interface. For landing and sign-in headings, use Geist at a heavy weight with tight tracking and a large size. This gives the same extreme scale contrast without a second display family, so the app's text stays consistent. (A separate display face such as Anton would also work, but it adds a font file for one heading style.)
- **Colour:** keep the existing neutral tokens (`--bg`, `--surface`, `--text-*`). Add one deep brand colour for primary actions and the navigation, and use the existing status colours (`--status-available`, `--status-busy`, `--status-offline`) for chargers. Tint the shadows to the brand colour instead of neutral grey.
- **Radius:** use the existing `--radius` (0.875rem) for cards, a smaller value for inputs and buttons, and full rounding for pills, such as the navigation bar and status badges.
- **Navigation:** a floating pill at the top of the landing page, and a bottom or top bar in the app, with filled active states and labels kept on mobile.
- **Hero and imagery:** a map or station photograph with a dark gradient overlay, used on the landing page only. Keep app screens free of decorative photography.
- **Sections:** separate with background colour changes. Use one inset rounded highlight panel per page at most.
- **Motion:** 200–300ms transitions on buttons, cards and map markers. Respect reduced-motion settings.
- **Responsive:** design mobile first, use `clamp()` for display type, and test from 360px. Avoid the clipping seen on the reference site's mobile hero.

The result would feel calm and considered, with the same restraint and rhythm, while looking like EV Spot rather than a copy of the reference.
