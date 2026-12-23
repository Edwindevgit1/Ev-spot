# Grounded Co. — Visual Design Analysis

Reference pages:

- https://thegrounded.co.in/ (homepage; hover effects in section 16)
- https://thegrounded.co.in/admin/login (admin sign-in)
- https://thegrounded.co.in/spatial-partners (registration form, see section 15)
- https://thegrounded.co.in/checkout/d256a742-472b-43a9-8835-6aeb4d3e5650 (product checkout, see section 15)

Purpose: a visual reference for EV Spot. This document describes design patterns and values. It does not reuse the site's branding, photography, copy, product names or assets.

## How this was gathered

- **Source:** server HTML, the two CSS bundles (Tailwind v4 utilities plus a theme block of CSS custom properties), and the rendered DOM from headless Google Chrome, for both pages.
- **Screenshots:** headless Chrome at 1440×900 (desktop), 390×844 (mobile fold of the homepage), 500×844 (admin login; headless Chrome's minimum window width is 500px, so true 390px was not captured for that page), and 1440×4000 (tall homepage capture).
- **Not verified:** other pages, hover and focus states, scroll-triggered animation, the homepage below the fold on mobile, product pages, and computed styles from DevTools. Anything in those areas is marked as an inference.

Labels used below:

- **[Observed]**: taken from the CSS, DOM or screenshots.
- **[Computed]**: calculated by me from observed values (for example a contrast ratio).
- **[Inferred]**: deduced from observed patterns, not measured.
- **[Recommendation]**: design advice for EV Spot.

---

## 1. Design philosophy

**[Observed]** The two pages show two moods built from one palette.

- **Homepage:** a single full-viewport hero. A top-down photograph of a rug on grass, a very large uppercase wordmark over it, one line of copy, two calls to action and a small "scroll" cue. Below it the page moves through a cream product section, a dark green rounded panel, then a footer on cream.
- **Admin login:** a calm, almost empty screen. A solid deep-green field, the wordmark in cream, a small label, one translucent card with two fields and one button, and a quiet "back" link. No imagery, no navigation, no footer.

The visual vocabulary is earthy and textile-led: natural light, muted greens and creams, restrained type.

**[Inferred]** What makes it feel premium and calm:

- Few colours, all tinted toward a natural palette. Cream and sage are used where most sites would use white and grey.
- One heavy condensed display face does the emotional work. Everything else is small, uppercase and widely spaced.
- Generous empty space. The admin page uses roughly a third of the viewport for content.
- Translucent surfaces (the admin card is cream at 5% opacity) instead of solid boxes, so cards look like part of the background.
- Photography carries the mood on the public page. The interface itself stays out of the way.

**[Recommendation]** For EV Spot, borrow the restraint, not the look. EV Spot is a utility product (finding and booking chargers), so calm should come from clarity and quiet surfaces, not earthy photography.

---

## 2. Colour palette

### Observed brand tokens (theme block, both pages)

| Token           | Value     | Observed use                                                                                                                                                   |
| --------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forest`        | `#01472e` | Dark green. The entire admin login background, the nav pill, the dark rounded homepage section, text on the sage button.                                       |
| `cream`         | `#fefae0` | Warm off-white. Wordmark and headline colour, light section and footer background. On the admin page it is used at low opacity for the card, borders and text. |
| `sage`          | `#ccd5ae` | Pale green. Primary button fill on both pages, and the "Admin Portal" label (at 70% opacity). Input focus border (at 50%).                                     |
| `wool-white`    | `#f7f3ec` | Warm light neutral (theme token; use not confirmed on screen).                                                                                                 |
| `olive`         | `#e9edc9` | Pale yellow-green (theme token; use not confirmed on screen).                                                                                                  |
| `muted-earth`   | `#7d5a3c` | Brown (theme token; use not confirmed on screen).                                                                                                              |
| `deep-obsidian` | `#1a1714` | Warm near-black (theme token; use not confirmed on screen).                                                                                                    |

### Observed translucent variants (admin login)

| Element                | Class                                  | Meaning                                                   |
| ---------------------- | -------------------------------------- | --------------------------------------------------------- |
| Card background        | `bg-cream/5`                           | Cream at 5% opacity over forest, with `backdrop-blur-sm`. |
| Card and input borders | `border-cream/10`                      | Cream at 10%.                                             |
| Input background       | `bg-cream/5`                           | Cream at 5%.                                              |
| Field labels           | `text-cream/50`                        | Cream at 50%.                                             |
| Placeholder text       | `placeholder:text-cream/20`            | Cream at 20%.                                             |
| Input focus border     | `focus:border-sage/50`                 | Sage at 50%.                                              |
| "Admin Portal" label   | `text-sage/70`                         | Sage at 70%.                                              |
| "Back to store" link   | `text-cream/20`, hover `text-cream/50` | Cream at 20%, 50% on hover.                               |

### Observed homepage variants

- Forest at low opacity for hairline borders and footer dividers (`forest/10`).
- Cream at 15–100% for the nav border, paragraph text and secondary text on dark areas.
- The nav pill is `forest` at 90% with a background blur.
- Shadows are tinted with forest (`rgba(1, 71, 46, …)`), not neutral grey.

### Observed utility colours

The theme also defines a grey scale, green/red/amber/blue/purple/teal ramps, and a "NEW" badge in a red close to `#fb2c36` / `#e40014`. Only the badge was seen on screen.

### Contrast **[Computed]**

Ratios computed from the observed opacities, ignoring the card's blur (so approximate):

| Pair                                                         | Ratio | Passes WCAG AA for body text (4.5:1)?           |
| ------------------------------------------------------------ | ----- | ----------------------------------------------- |
| Cream input text on input background                         | 7.95  | Yes                                             |
| Forest text on sage button                                   | 7.05  | Yes                                             |
| "Admin Portal" label (sage/70 on forest)                     | 4.26  | Just below, but it is bold, uppercase and small |
| Field labels (cream/50 on card)                              | 3.50  | No                                              |
| "Back to store" hover (cream/50 on forest)                   | 3.76  | No                                              |
| Placeholder and "Back to store" resting (cream/20 on forest) | 1.74  | No                                              |

**[Recommendation]** Do not copy the 20% and 50% opacity text. It looks refined but fails accessibility, and the "Back to store" link is nearly invisible. For EV Spot, keep labels at 70% or higher and links at a visible colour.

### Not verified

- The exact rendered overlay on the homepage hero photograph.
- Whether the grey scale is used anywhere visible.

**[Recommendation]** Keep the principle that surfaces are tinted, not neutral. Do not copy `forest` or `cream` values unchanged into a product that is not a rug brand.

---

## 3. Typography system

### Families (observed)

| Role                          | Family                                                                              | Evidence                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Display / wordmark / headings | **Anton**                                                                           | `font-display` on every large heading, including the admin page `h1`. |
| Body and UI                   | **Geist** is the sans (body and UI). **Heebo** is what the site calls `font-serif`. | CSS theme: `--font-sans: "Geist"`, `--font-serif: var(--font-heebo)`. |
| Malayalam script              | **Hind Siliguri**                                                                   | Loaded for regional-language headings on the homepage.                |
| Monospace                     | System stack                                                                        | Defined, not seen in use.                                             |

### Scale (observed)

**Homepage**

- Hero wordmark: viewport-sized (about `15vw` to `18vw` on small screens, `9rem` at medium), line-height 0.8, tracking tighter, uppercase.
- Section headings: `text-4xl` (2.25rem), tracking tighter, leading none, uppercase; some `text-5xl` to `text-6xl`.
- Eyebrow and button labels: `text-xs`, tracking `0.25em` and `0.12em`, uppercase.
- Body copy: `text-base` to `text-lg`, `leading-relaxed` (1.625).

**Admin login**

- Wordmark: `text-5xl` (3rem), uppercase, tracking tighter. A fixed size, not viewport-based.
- Sub-label ("Admin Portal"): `text-xs`, bold, tracking `0.2em`, uppercase.
- Field labels: `text-xs`, bold, tracking `0.15em`, uppercase.
- Input text: `text-sm`.
- Button label: `text-xs`, bold, tracking `0.2em`, uppercase.
- Back link: `text-xs`.

### Hierarchy (observed)

Extreme contrast of scale. One large heavy word sits above very small, bold, widely tracked uppercase labels. There are almost no mid-sized steps. Everything on the admin page that is not the wordmark is `text-xs` or `text-sm`.

**[Recommendation]** Use one display face sparingly for page titles and hero moments. The small, bold, tracked uppercase label is the most reusable pattern: it works for form labels, section labels and buttons without any extra size steps. For EV Spot, keep Geist for body text and use a heavy weight of the same family for the display moments.

---

## 4. Spacing system

### Observed

- Tailwind base unit `0.25rem` (4px); all observed steps are multiples of it.
- **Homepage:** sections use `py-16` on small screens and `py-24` from `sm`. Horizontal padding is `px-4` to `px-12`. The dark panel is inset with `mx-4`.
- **Admin login:**
  - Page: `px-4 py-12`, content centred vertically and horizontally.
  - Container: `max-w-sm` (24rem).
  - Wordmark block to card: `mb-10` (2.5rem).
  - Card padding: `p-8` (2rem).
  - Between fields: `space-y-5` (1.25rem).
  - Label to input: `mb-2` (0.5rem).
  - Input padding: `px-4 py-3`.
  - Button padding: `py-4`.
  - Card to back link: `mt-6`.

### Not verified

- Exact computed heights of inputs and buttons (only the classes were read).

**[Recommendation]** Use a 4px base with steps of 4, 8, 12, 16, 20, 24, 32, 40, 64, 96. A form card of about 32px padding with 20px between fields and a 24rem maximum width is a comfortable pattern for sign-in screens.

---

## 5. Layout principles

**[Observed]**

- **Homepage hero:** full height (`100svh`, minimum `600px`), single centred column.
- **Product sections:** a grid that drops from 3 to 2 to 1 columns as the screen narrows. Max widths `max-w-5xl` to `max-w-6xl`; paragraphs `max-w-lg` to `max-w-xl`.
- **Images:** `aspect-[4/3]` (5 uses) and `aspect-square` (2 uses), all 34 images `object-cover`.
- **Sections** are separated by a change of background colour, not dividing lines. The dark panel is inset (`mx-4`) with a very large radius (`rounded-[5rem]`).
- **Admin login:** a single column, vertically and horizontally centred (`flex items-center justify-center`, `min-h-screen`). Nothing else on the page: no header, navigation or footer.

**[Recommendation]** Centre single-purpose screens (sign-in, verification) and keep them to one column of about 24rem. Separate sections with background changes. Keep an inset rounded panel for one highlight per page.

---

## 6. Header, navigation and footer

### Navigation (observed, homepage)

- **Desktop:** a floating pill centred at the top, about 64px tall (`h-16`), fully rounded, forest at 90% with background blur, a thin cream border at 15% and a green-tinted shadow. Two icon-plus-label items; the active one is a filled cream circle with a dark icon.
- **Mobile:** the same pill, more compact, labels still visible, with a "NEW" badge on one item.
- Whether the pill stays fixed on scroll was not verified in the first pass; see the follow-up below, which answers it from the site's HTML and JavaScript.

### Navigation: hover, scroll and dock behaviour (observed in the page source and JS bundle, 2026-12-04)

The homepage navbar is a **dock** (macOS-style), not a plain link bar.

**Container**

- Wrapper: `fixed inset-x-0 top-3 md:top-4 z-50`, centred, `pointer-events-none` (only the pill takes pointer events).
- Desktop pill (`md:` and up): `h-16`, `rounded-full`, `border border-cream/15`, `bg-forest/90`, `backdrop-blur-md`, `px-4 pt-3`, `gap-4`, shadow `0 20px 50px -15px rgba(1,71,46,0.6)`. The pill is 64px tall but items start at `pt-3` (12px), so a magnified item can grow past the bottom edge.
- Mobile pill (below `md`): `p-1 gap-1`, same border/background/blur, shadow `0 14px 34px -14px rgba(1,71,46,0.7)`. Items are labelled.

**Items (desktop)**

- Icon-only circles, 40×40 at rest, 20px icon (Lucide, `strokeWidth` 1.75). No visible text label until hover.
- Idle: `bg-cream/10 text-cream`; hover: `bg-cream/20` (`transition-colors`).
- Active page: `bg-sage text-forest`.
- Focus: 2px sage outline, 2px offset.

**Hover: magnification**

- The pointer's horizontal distance to each item's centre drives its size: **40px at 150px or more away, 72px directly under the pointer**, linear in between. The icon scales with it: **20px → 34px → 20px**.
- Size is passed through a spring: `mass 0.1, stiffness 150, damping 12` (a slight overshoot, which gives the "bouncy" feel).
- Leaving the pill resets the pointer to infinity, so every item springs back to 40px.

**Hover: tooltip**

- On hover or keyboard focus a label pill appears under the item: `rounded-full bg-cream px-3 py-1 text-forest shadow-md`, 10px, bold, uppercase, `tracking-[0.18em]`. It enters from `y -8, opacity 0` to `y 0, opacity 1` and leaves with a small upward fade.

**Badge**

- A "New" badge (`bg-maroon text-cream`, 9px, bold, uppercase, `tracking-[0.12em]`, `rounded-full`) sits at `-right-3 -top-1.5` of an item until the person has visited that page (remembered in `localStorage`).

**Scroll**

- The whole navbar **hides on scroll down and returns on scroll up**: once `scrollY > 140` and the page is moving down, the wrapper gets `-translate-y-[150%]`; scrolling up restores `translate-y-0`. Transition: `500ms cubic-bezier(0.22, 1, 0.36, 1)`.

**Mobile**

- Labels shown: 11px, bold, uppercase, `tracking-[0.18em]`, `h-11 px-4`, icon 16px. Inactive text `cream/85`.
- The active item has a sage pill behind it that **slides between items** (shared `layoutId`, spring `stiffness 380, damping 32`).

**EV Spot adaptation** (`client/src/components/common/DockNav.tsx`)

- Same pill, magnification, tooltip, scroll-hide and mobile marker, using the project's forest/cream/sage tokens (the pill stays forest in dark mode as well, with the cream border keeping it visible on obsidian).
- Items: Home, then a final **profile** item. Signed in, it shows the person's initial; clicking it opens a card with their name, role, email, phone and a link to the full profile, plus Log out and the theme toggle. Signed out, it shows a user icon with Log in and Sign up.

### Footer (observed, homepage)

- Cream background, a 1px top border in forest at 10%, `py-8`, `px-6`.

### Admin login (observed)

- No header, navigation or footer. The only way out is a small "← Back to store" text link under the card.

**[Recommendation]** A floating pill works well for a map-and-booking app. For sign-in screens, drop the navigation entirely and keep only a quiet way back. Keep that link readable (see the contrast table).

---

## 7. Buttons, cards, inputs, borders, shadows and radii

### Buttons (observed)

- **Primary (both pages):** sage fill, forest text, bold, small, uppercase, wide tracking (`0.2em`). On the admin page it is full width, `py-4`, `rounded-xl`, and hovers to cream with a 300ms colour transition. A disabled state drops to 50% opacity.
- **Secondary (homepage):** a 1px cream outline on a transparent background, uppercase, square corners.
- **Pill:** navigation items are `rounded-full`.
- Hover scale of 105% and 110%, and forest-tinted focus rings, appear in the homepage CSS; usage was not verified.

### Admin card (observed)

`bg-cream/5 backdrop-blur-sm border border-cream/10 rounded-2xl p-8 space-y-5`. A translucent, blurred, hairline-bordered panel with no shadow.

### Inputs (observed)

`w-full bg-cream/5 border border-cream/10 text-cream rounded-xl px-4 py-3 text-sm`, with `focus:outline-none focus:border-sage/50` and a colour transition. Placeholders are cream at 20%. Native `required` is used on both fields.

### Radii (observed)

- Theme base: `0.625rem` (10px).
- Admin card: `rounded-2xl`. Inputs and button: `rounded-xl`.
- Homepage large panels: `rounded-[2rem]`, `rounded-[2.5rem]` (39 uses), `rounded-[3rem]`, `rounded-[5rem]`.
- Pills: `rounded-full`.

### Borders and shadows (observed)

- Hairlines at 1px, in cream or forest at low opacity. No heavy borders.
- Homepage: `shadow-2xl` on large panels, green-tinted custom shadows on the nav. The admin card has no shadow; depth comes only from the blur and the border.

**[Recommendation]** Use one radius family (10–12px for controls, 16–20px for cards, full for pills). Prefer a hairline border plus a subtle tint over drop shadows on dark screens. Tint shadows to the brand colour on light screens.

---

## 8. Image presentation, cropping and aspect ratios

**[Observed]**

- Homepage: all 34 images use `object-cover`. Product tiles use 4:3 and square frames. The hero is a full-bleed top-down photograph with a darkening layer so the cream wordmark reads. Subjects sit in the lower centre, leaving room for the headline.
- Admin login: no images and no icons. The brand is carried entirely by the wordmark and colour.
- A faint **noise texture** covers the admin page: a fixed, full-screen overlay at 4% opacity, generated from an inline SVG (`feTurbulence`, fractal noise, base frequency 0.65, 3 octaves), with pointer events off. It gives the flat green a subtle paper-like grain.

**[Recommendation]** For EV Spot, use consistent aspect ratios for station imagery (for example 4:3) and always put an overlay under text on photos. A very low-opacity noise layer is a cheap way to add warmth to a flat colour field; keep it under 5% and make sure it does not hurt performance on low-end phones (the original sets `will-change: transform`).

---

## 9. Section transitions and visual hierarchy

**[Observed]**

- Homepage: hard edges between sections with a change of background colour. No wave dividers or diagonal cuts. The hero wordmark is the focal point; the dark rounded panel is the one deliberate contrast moment.
- Admin login: one focal point (the wordmark), then one card, then a whisper-quiet link. Visual weight steps down in three clear levels.

**[Recommendation]** Limit each screen to one focal point and make everything else visibly quieter. Use background colour changes to separate sections.

---

## 10. Animations, hover effects and scrolling

### Observed in the CSS and classes

- Durations in use: `200ms`, `300ms` (most common, 59 uses), `500ms`, `700ms` (35 uses).
- Easing: `cubic-bezier(0.4, 0, 0.2, 1)`, plus `ease-out` and `ease-in`.
- Admin login: colour transitions on input focus (`transition-colors`) and a 300ms hover transition on the button (sage to cream) and the back link.
- Scale transforms of 105% and 110% exist in the homepage CSS.

### Not verified

- What the homepage animations are attached to, whether the hero plays a reveal on load, and how the page responds to scrolling. Both pages looked static in single-frame screenshots, which would not show a reveal.

**[Recommendation]** Use 200–300ms for hover, focus and press feedback; reserve 500–700ms for larger reveals. Use a standard ease-in-out curve. Keep motion functional, and respect `prefers-reduced-motion`.

---

## 11. Desktop and mobile observations

### Homepage, desktop (1440×900, observed)

Full-viewport hero with a centred, very large wordmark and the photograph visible around it. The nav pill is centred at the top. The two hero buttons stack in the centre.

### Homepage, mobile (390×844, observed)

- The nav becomes a compact pill with labels still visible and a "NEW" badge.
- **Issue seen:** the hero text clips at the right edge. The paragraph and the outlined button run past the viewport, so copy and button are cut off.
- The photograph crops to a portrait frame, which works better than the landscape version.

### Admin login, desktop (1440×900, observed)

A solid forest field with the noise grain. The wordmark and sub-label sit centred above a 24rem-wide translucent card. The sage button is the brightest element on the page. The back link is barely visible.

### Admin login, narrow (500×844, observed)

The layout is identical to desktop. The card keeps its side margins (`px-4`) and stays centred, and nothing clips or wraps. The wordmark does not scale down (it is a fixed `text-5xl`). True 390px was not captured, but the single fluid column with `px-4` margins would be expected to hold there **[Inferred]**.

### What to take from this

- The admin page is a good model for responsive sign-in: one centred column, a maximum width, side padding, and no viewport-unit type.
- The homepage hero's mobile clipping is a warning: test every hero at 360–390px and make text wrap.

---

## 12. Elements to adapt, not copy

| Element                                           | Why not copy                                            | How to adapt for EV Spot                                                                                                                            |
| ------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rug and sheep photography                         | The brand's own imagery.                                | Use map or station imagery, or a plain colour field, with an overlay for text.                                                                      |
| The "GROUNDED" wordmark in Anton                  | The brand name in a distinctive display face.           | Pick EV Spot's own wordmark treatment, or use a heavy weight of Geist.                                                                              |
| Earthy palette (`#01472e`, `#fefae0`, `#ccd5ae`)  | It would make EV Spot look like a rug brand.            | Keep the approach (tinted neutrals, one deep colour, one pale accent) with EV Spot's own colours, and keep status colours for charger availability. |
| Copy and product names                            | They belong to the brand.                               | Write EV Spot's own copy.                                                                                                                           |
| Floating green pill navigation                    | A good pattern with a distinctive look.                 | A similar floating bar in EV Spot colours and labels.                                                                                               |
| Inset `rounded-[5rem]` dark panel                 | A signature move that is gimmicky if overused.          | One rounded highlight per page at 16–24px.                                                                                                          |
| Very large display type (up to 18vw)              | Works for a single brand word.                          | Only on landing and sign-in screens.                                                                                                                |
| Translucent card with 20% and 50% opacity text    | Fails contrast (see section 2).                         | Use the translucent card, but keep text at 70% opacity or higher.                                                                                   |
| Full-screen solid colour with a faint noise layer | A strong mood, but the effect is specific to the brand. | A subtle grain on sign-in screens only, under 5%.                                                                                                   |
| Mobile hero overflow                              | A bug, not a pattern.                                   | Do not copy.                                                                                                                                        |

---

## 13. Principles to keep for EV Spot

1. **Warm restraint:** neutral surfaces tinted toward one brand colour, not pure white and black.
2. **One focal moment per screen**, with everything else visibly quieter.
3. **Tiny, bold, tracked uppercase labels** for form labels, buttons and eyebrows, so one display size can stand alone above them.
4. **Translucent surfaces and hairline borders** on dark screens instead of heavy boxes and shadows.
5. **Generous spacing:** a centred 24rem column for sign-in, with 32px card padding and 20px between fields.
6. **Soft structure:** pill navigation and one radius family used consistently.
7. **Motion with purpose:** 200–300ms for feedback, a standard ease, and reduced-motion support.
8. **Accessible by default:** quiet text must still meet 4.5:1. Never go below it for the sake of style.
9. **Test the edges:** check every screen at 360–390px and make sure text wraps.

---

## 14. Adapting this to EV Spot

EV Spot already has a foundation to build on: Geist as the sans font, a token-based theme in `client/src/styles/theme.css`, light and dark modes, and status colours for charger availability. The Grounded approach would adapt like this:

- **Public screens (home, landing):** a single hero with one large heading and the eyebrow-label pattern, over a station or map image with a dark overlay. Keep the nav as a floating pill.
- **Sign-in and sign-up screens:** follow the admin login's composition. A centred 24rem column, a small brand wordmark with a bold uppercase sub-label ("Admin" for the admin portal), and one translucent card with uppercase field labels, `rounded-xl` inputs and a full-width primary button. A subtle grain over a solid brand-colour background would give it the same quiet feel. Keep labels, placeholders and the back link above 4.5:1.
- **Admin portal:** a dark variant of the same system, with sage-style accent buttons and a clear but quiet link back to the main app.
- **Colour:** keep the existing neutral tokens, add one deep brand colour for primary actions and one pale accent for dark screens, and keep the status colours for availability.
- **Type:** keep Geist. Use a heavy weight with tight tracking for the single display heading on landing and sign-in screens. Use small, bold, tracked uppercase for labels and buttons.
- **Shape:** one radius family: 10–12px controls, 16–20px cards, full pills.
- **Motion:** 200–300ms transitions on buttons, inputs and links, and reduced-motion support.
- **Responsive:** a fluid single column with side padding for forms, and `clamp()` for display type so it never clips.

The result would feel calm and considered, with the same restraint and rhythm, while looking like EV Spot and not a copy of the reference.

---

## 15. Registration and checkout pages (added 2026-12-08)

Method: page HTML, both CSS bundles, the rendered checkout DOM, and headless Chrome screenshots at 1440px and 500px wide. Nothing was submitted or clicked. Hover and focus styles below are read from class names, not seen on screen. Labels are the same as above.

**Note on palette advice.** Sections 2 and 12 advise against copying the exact colours. `client/src/styles/theme.css` has since adopted them, so the tokens below follow the project as it is now. Whether to keep that is your call.

### 15.1 Shared language **[Observed]**

- **Colour:** `cream #fefae0` canvas, `forest #01472e` text and primary fill, `wool-white #f7f3ec` panel, `sage #ccd5ae` badge and accent, `muted-earth #7d5a3c` numerals and asterisks, `maroon #800000` registration headline, `deep-obsidian #1a1714` stock line.
- **Type:** Anton (display, uppercase, tight tracking), Geist (body and UI), Heebo (checkout product heading and delivery heading, weight 300). Hind Siliguri is loaded but was not seen on these two pages. The Malayalam product name sits in a Heebo-styled heading; the glyph font that renders it was not verified.
- **Navigation:** a 64px (`h-16`) top bar with a 1px `forest/10` bottom border, translucent cream (80–90%) with blur, a tracked uppercase back link and the wordmark. No menu. Sticky on checkout; not sticky on registration.
- **Background:** flat cream with a fixed SVG noise layer at 4% opacity. Checkout also has five slowly drifting SVG line groups (19–31s loops).

### 15.2 Spatial partner registration **[Observed]**

**Layout**

- `max-w-6xl`, two columns `0.85fr / 1.15fr`, 80px gap, stacking to one column below `lg`.
- Left column is sticky: eyebrow, three-line headline (up to `text-8xl`, line-height 0.86), 80px hairline, intro, numbered benefits (01–03), required-field note.
- Section padding 64px, 96px from `md`.

**Form panel**

- `wool-white`, 1px `forest/10` border, **square corners**, padding 24 / 40 / 48px.
- Shadow `0 30px 80px -50px rgba(1,71,46,0.45)`.
- Three fieldsets with Anton legends; 40px between sections, 32px between fields; two-column field rows.

**Controls**

| Control                         | Styling                                                                                                                      |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Label                           | 11px, bold, uppercase, tracking `0.2em`, `forest/75`; asterisk in `muted-earth`                                              |
| Text input, select, textarea    | Underline only (`border-b forest/20`), transparent, 16px text, 12px vertical padding; focus turns the underline solid forest |
| Choice chip (checkbox or radio) | 1px `forest/15` square box, 14px text, 10×16px padding; hover `forest/40`; checked is forest fill with cream text            |
| Submit                          | Full width, square, forest with cream, 12px bold uppercase, tracking `0.24em`; hover `deep-obsidian`; disabled 65% opacity   |
| Error line                      | Centred 14px red below the button, space reserved                                                                            |
| Focus                           | 2px forest outline with offset on links, chips and button                                                                    |

### 15.3 Product checkout **[Observed]**

**Layout**

- `max-w-7xl`, two equal columns, 80px gap. Left: gallery, care/delivery tabs, trust strip. Right: eyebrow, name, price, steps, quantity, button, description, spec grid.
- Ends with an inset forest panel: `rounded-[3.5rem]`, 16px side margin, 80px vertical padding, `shadow-2xl`, centred cream text.

**Components**

| Component      | Styling                                                                                                                     |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Gallery        | Square, 16px radius; sage pill badge top left; 36px circular cream arrows; dots, the active one elongated; 500ms cross-fade |
| Thumbnails     | 64px, 12px radius; selected has a 2px forest ring with offset; others 50% opacity                                           |
| Tabs           | Bordered 16px card; 12px uppercase; active has a 2px forest underline                                                       |
| Accordion      | Rows split by `forest/10` hairlines, 12px bold uppercase, small chevron                                                     |
| Trust strip    | Icon and uppercase label pairs, `forest/5` fill, 12px radius                                                                |
| Price          | Anton, `clamp(2rem, 6vw, 3.75rem)`; old price struck by a 1.5px line tilted -6°; discount pill `forest/10`                  |
| Step indicator | 28px numbered circles joined by a hairline; current is solid forest, next is faded                                          |
| Quantity       | 32px square buttons, 8px radius, `forest/20` border                                                                         |
| Primary button | Full width, forest with cream, `rounded-[2.5rem]`, tracking `0.2em`; hover swaps to sage with forest text                   |
| Spec grid      | Two columns; tiny bold label over a semibold value; bottom hairline, no boxes                                               |

At 500px both pages stack to one column with no clipping seen. 360–390px was not captured.

### 15.4 Contrast **[Computed]**

| Pair                               | On cream | AA body text (4.5:1)                                               |
| ---------------------------------- | -------- | ------------------------------------------------------------------ |
| forest                             | 10.28    | Pass                                                               |
| forest/75                          | 5.18     | Pass (5.03 on wool-white)                                          |
| forest/70                          | 4.52     | Barely passes (4.41 on wool-white: fails, which affects the chips) |
| forest/40 (inactive tab)           | 2.17     | Fail                                                               |
| forest/35 (hints, old price)       | 1.94     | Fail                                                               |
| forest/30 (placeholder, next step) | 1.75     | Fail                                                               |
| maroon                             | 10.41    | Pass                                                               |
| muted-earth                        | 5.87     | Pass                                                               |

### 15.5 Adapting to EV Spot **[Recommendation]**

| Grounded pattern                              | EV Spot use                                            |
| --------------------------------------------- | ------------------------------------------------------ |
| Sticky intro beside a long form               | Add station, Add charger, owner registration           |
| Fieldsets with display legends                | Group station forms: Station, Chargers, Pricing, Hours |
| Choice chips                                  | Connector types, charger status filters, amenities     |
| Step indicator                                | Booking: Review, Approve, Confirmed                    |
| Large display price with a quiet formula line | Estimated cost on booking review (`14 kWh × ₹18`)      |
| Hairline spec grid                            | Charger, vehicle and station specifications            |
| Gallery with thumbnails                       | Station photos                                         |
| Inset forest panel                            | At most one per page, for a key message                |

Guidelines:

1. Use one shape language per screen. The two pages differ (square registration, rounded checkout). EV Spot should keep the rounded one, which matches its 10px base radius.
2. Prefer bordered inputs over underline-only inputs in dense dashboards; they are easier to find and tap.
3. Keep secondary text at 75% forest or stronger, and never use 30–40% for anything that must be read.
4. Do not use maroon for headlines in EV Spot: it reads as an error next to status colours.
5. Skip the drifting background lines on map, booking and dashboard screens. Respect `prefers-reduced-motion` anywhere motion is used.
6. Never rely on colour alone for charger status; pair it with text or an icon.
7. Do not reuse Grounded's wordmark, photography or copy.

### 15.6 Reusable tokens

Colour values and families are **[Observed]**. Token names and the grouping are **[Recommendation]**.

```css
:root {
  /* colour */
  --cream: #fefae0;
  --wool: #f7f3ec;
  --olive: #e9edc9;
  --sage: #ccd5ae;
  --forest: #01472e;
  --earth: #7d5a3c;
  --obsidian: #1a1714;

  /* text and lines, as forest opacity */
  --text-body: color-mix(in srgb, var(--forest) 75%, transparent);
  --line: color-mix(in srgb, var(--forest) 10%, transparent);
  --line-control: color-mix(in srgb, var(--forest) 20%, transparent);

  /* type */
  --font-display: "Anton", sans-serif; /* EV Spot currently uses Geist */
  --font-body: "Geist", sans-serif;
  --text-eyebrow: 0.625rem; /* 10px, tracking .3em */
  --text-label: 0.6875rem; /* 11px, tracking .2em */
  --text-button: 0.75rem; /* 12px, tracking .2em to .24em */

  /* spacing (4px base) */
  --space-field: 2rem;
  --space-group: 2.5rem;
  --space-column: 5rem;
  --nav-height: 4rem;

  /* shape */
  --radius-control: 0.625rem;
  --radius-media: 1rem;
  --radius-pill: 9999px;

  /* depth */
  --shadow-panel: 0 30px 80px -50px rgb(1 71 46 / 0.45);
}
```

---

## 16. Homepage hover reveals (added 2026-12-08)

Sources: the homepage's JavaScript and CSS, and headless Chrome at 1440×900 with a simulated mouse. This answers parts of the "Not verified" notes in sections 7 and 10.

### 16.1 "GROUNDED" letters show photos **[Observed]**

- Each of the eight letters is its own hover target (pointer cursor).
- On hover the solid cream letter fades out (0.1s) and a photograph appears **clipped inside the letter shape**. It returns to cream on leave.
- While hovered the photo pans from `50% center` to `10% center` over 3s, ease-in-out.
- The photos follow the wool process. By filename: G shearing, R cleaning, O carding, U rovings, N spinning, D yarn, E rovings, D yarn.
- Technique: `background-clip: text` with a transparent text fill, layered over the solid letter.
- Entrance: letters spring in 0.08s apart, then each flashes sage once in sequence.
- Above the word, "A HOME" is followed by a rotating phrase (every 3.5s): handcrafted, thoughtfully designed, perfectly grounded. This is automatic, not hover.

### 16.2 "REAL HOMES" spotlight **[Observed]**

- Hovering the heading grows a 250px maroon circle under the pointer (0.5s, `cubic-bezier(0.33, 1, 0.68, 1)`).
- Inside the circle the same words show in cream, aligned with the heading, so it reads like a lens.
- The circle trails the pointer (15% of the remaining distance each frame). The system cursor is hidden.
- The component can show a different word inside the circle; here both are "Real Homes".

### 16.3 "Real Homes" tiles **[Observed]**

- Hover (from the `md` breakpoint) or keyboard focus fades in a maroon overlay at 80% (0.3s), with "Tap to explore" (sage, 12px, tracked uppercase) and the name (cream, Anton) at the bottom left.
- The photo also scales to 103% (0.7s).
- Tiles show in pairs and advance every 4.5s, pausing on hover, press, focus, when off screen and when a dialog is open. The second tile enters 130ms after the first.
- A faint woven line grid (2.5–4.5% opacity) sits over each photo.

### 16.4 Other hover states **[Observed in classes, not hovered]**

| Element                | Hover                                                              |
| ---------------------- | ------------------------------------------------------------------ |
| Sage hero button       | Lifts 2px, turns maroon with cream text; its arrow moves 4px right |
| Outline hero button    | Fills cream with forest text                                       |
| Larger product images  | Scale to 105% (0.7s)                                               |
| Rounded forest buttons | Turn sage with forest text                                         |
| Dock navigation        | See section 6                                                      |

### 16.5 For EV Spot **[Recommendation]**

| Effect                | Use it?                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Photos inside letters | Landing page wordmark only, for example EV SPOT with charging or road photos              |
| Spotlight lens        | At most one landing heading. Not in the app; keep the normal cursor on anything clickable |
| Tile overlay          | Good for station cards: show "View station", distance and ₹/kWh                           |
| Lift and arrow nudge  | Good on primary calls to action                                                           |

- Never hide required information behind hover. Touch screens have none, so show name, status and price by default.
- Offer the same reveal on keyboard focus. Only the tiles do this here; the letters and spotlight respond to the mouse only.
- Turn off panning, trailing and auto-advance under `prefers-reduced-motion`.
- Use forest, not maroon, for overlays, so they don't read as errors beside charger status colours.
