# client

The EV Spot frontend: one React + TypeScript + Vite app. Drivers and station owners use the public pages, and administrators use the area under `/admin`.

| Dev URL               |         |
| --------------------- | ------- |
| http://localhost:5173 | the app |

```bash
npm install                 # once, in this folder
npm run dev                 # needs the services running; vite.config.ts says which serves what
npm run typecheck && npm run build
npm run lint
```

## Structure (follows the Save-Bite client pattern)

```
src/
  App.tsx, main.tsx    entry point: theme, Redux store, session check, toaster
  routes/              AppRoutes.tsx (the route table) and the guards (PublicRoute, ProtectedRoute, AdminPublicRoute, AdminRoute)
  pages/               grouped by area: Home, Profile, NotFound, auth/ (Login, Signup, AdminLogin), admin/ (AdminDashboard)
  components/          AuthInitializer, AppToaster, layouts/ (MainLayout, AuthLayout, AdminLayout), ui/ (EasyUI components)
  constants/           apiRoutes.ts (backend paths), appRoutes.ts (frontend paths), messages.ts (UI text)
  services/            api.ts (the one Axios instance) + auth.service.ts (one function per backend call)
  types/               auth.types.ts (AuthUser, LoginData, ApiEnvelope, ...)
  redux/               store.ts + authSlice.ts (only the user lives here)
  hooks/               reduxHooks.ts (typed useAppDispatch / useAppSelector)
  utils/               apiError.ts (turns any thrown error into { message, status, code, errors }), roleHome.ts
  lib/                 utils.ts (cn helper), notify.ts (toasts), motion-tokens.ts (EasyUI spring settings)
  theme/               ThemeProvider.tsx, ThemeToggle.tsx (light / dark / system)
  styles/              theme.css (EasyUI light and dark tokens, Geist, status colours)
```

Flow: `page -> service -> api.ts -> server`. Pages never contain a URL string; services unwrap the
`{ success, message, data }` envelope and return typed data.

### How auth works

- Tokens are **httpOnly cookies** set by the server. No script can read them, so Redux holds only the **user**.
- `AuthInitializer` asks the server who you are on every page load, then renders the app.
- `api.ts` refreshes an expired session on a 401 and retries once. Parallel 401s share **one** refresh call
  (the refresh token rotates, so two at once would look like theft).
- `userLoggedOut` vs `clearCredentials`: an explicit logout leaves nothing to return to; an expired session
  remembers the page so login can send you back.
- One frontend means one session: the user and admin sign-in pages set the same cookies, so signing in as one
  replaces the other in the same browser.
- Admin sign-in uses its own endpoint (`/auth/admin/login`), which gives a session only to admins. The route guard
  reads the role for display; the server checks it on every admin API.

### Feature modules

`src/modules/<feature>/` holds the feature areas (map, booking, walk-in, payment, wallet, car, ...). `payment/` is shared by the
driver's and owner's screens (what is due, the guarded Pay, the owner's energy correction); the client prices nothing and decides no
eligibility, and after any conflict (409) it reads the session again instead of retrying. The **charging assistant** is in
`src/modules/agent/`; see [its README](src/modules/agent/README.md) for the chat, the cards and the map integration.

### Adding a feature

1. Paths in `constants/apiRoutes.ts` and `appRoutes.ts`, types in `types/`.
2. A function per call in `services/auth.service.ts` (or a new `services/<domain>.service.ts`).
3. A slice in `redux/` only if several pages share the state.
4. The page in `pages/`, registered in `routes/AppRoutes.tsx` (inside the right guard).
5. Use EasyUI components from `components/ui/`. To add a new one, see "EasyUI components" below.

## Theme

`src/styles/theme.css` holds EasyUI's light and dark tokens (zinc surfaces, Geist, JetBrains Mono).
Changed from EasyUI: `--text-muted` and `--text-subtle` (contrast), plus added `--border-input` (3:1 control borders)
and status colours (available, busy, offline). Each `index.html` has a small script that sets the theme before first paint.

## EasyUI components (`src/components/ui`)

| Component           | Used by                                 |
| ------------------- | --------------------------------------- |
| Button, Form, Login | sign-in pages (user and admin), layouts |
| Sign Up             | sign-up page                            |

Installed with `npx shadcn@latest add Surajmaurya1/easyui/<name>` into a scratch folder, reviewed, then adapted.
Their markup, layout and spacing are EasyUI's. Changes:

- Hardcoded dark hex colours replaced by theme tokens, so they work in light and dark.
- Labels tied to inputs (`htmlFor` / `id`), errors linked with `aria-describedby`, first invalid field focused on submit.
- 44px controls, 14px input text, bigger show-password hit area, bigger switch.
- Login: removed GitHub, "Remember me" and the 6-character password minimum. Sign Up: removed GitHub, made the Terms
  checkbox optional (`requireTerms`), added a `topSlot` prop. One "Continue with Google" button.

To add another component: install it into a scratch folder, review it, adapt it the same way, and put it in
`src/components/ui`.

## Deliberate differences from Save-Bite

Same structure, fixed weaknesses: no tokens in JavaScript memory, the admin area is in the same app behind a route
guard while the server checks the role on every admin endpoint, theme tokens instead of hardcoded colours (light
and dark), and accessible, labelled form controls.
