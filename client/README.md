# client

Two independent React + TypeScript + Vite apps. Each has its own copy of the theme and the EasyUI components it uses, so changing one never affects the other.

| Folder | For | Dev URL |
|---|---|---|
| `web/` | drivers and station owners | http://localhost:5173 |
| `admin/` | administrators | http://localhost:5174 |

```bash
npm install                 # once, at this folder
npm run dev:web             # needs server/auth-service running on :4001
npm run dev:admin
npm run typecheck && npm run build
```

## Structure of each app (follows the Save-Bite client pattern)

```
src/
  constants/    apiRoutes.ts (backend paths), appRoutes.ts (frontend paths), messages.ts (UI text)
  services/     api.ts (the one Axios instance) + one <domain>.service.ts per backend domain
  types/        DTO and envelope types per domain
  redux/        store.ts + one slice per concern (authSlice)
  hooks/        reduxHooks.ts (typed useAppDispatch / useAppSelector)
  utils/        apiError.ts (turns any thrown error into { message, status, code, errors })
  routes/       AppRoutes.tsx (the route table) and the guards (ProtectedRoute, PublicRoute / AdminRoute)
  components/   AuthInitializer, layouts/ (AuthLayout, MainLayout / AdminLayout), ui/ (EasyUI components)
  lib/          utils.ts (cn helper), motion-tokens.ts (EasyUI spring settings)
  theme/        ThemeProvider.tsx, ThemeToggle.tsx (light / dark / system)
  styles/       theme.css (EasyUI light and dark tokens, Geist, status colours)
  pages/        grouped by area (auth/, admin/, ...)
```

Flow: `page -> service -> api.ts -> backend`. Pages never contain a URL string; services unwrap the
`{ success, message, data }` envelope and return typed data.

### How auth works

- Tokens are **httpOnly cookies** set by the auth service. No script can read them, so Redux holds only the **user**.
- `AuthInitializer` asks the server who you are on every page load, then renders the app.
- `api.ts` refreshes an expired session on a 401 and retries once. Parallel 401s share **one** refresh call
  (the refresh token rotates, so two at once would look like theft).
- `userLoggedOut` vs `clearCredentials`: an explicit logout leaves nothing to return to; an expired session
  remembers the page so login can send you back.
- Cookies are shared across `localhost` ports in development, so an owner logged in on :5173 is also "logged in"
  on :5174. The admin app asks `/auth/admin/me`, and the server answers 403. Use separate subdomains in production.

### Adding a feature

1. Paths in `constants/apiRoutes.ts` and `appRoutes.ts`, types in `types/`.
2. A function per call in `services/<domain>.service.ts`.
3. A slice in `redux/` only if several pages share the state.
4. The page in `pages/`, registered in `routes/AppRoutes.tsx` (inside the right guard).
5. Use EasyUI components from `components/ui/`. To add a new one, see "EasyUI components" below.

## Theme

`src/styles/theme.css` in each app holds EasyUI's light and dark tokens (zinc surfaces, Geist, JetBrains Mono).
Changed from EasyUI: `--text-muted` and `--text-subtle` (contrast), plus added `--border-input` (3:1 control borders)
and status colours (available, busy, offline). The two apps have separate copies, so keep a change in sync by hand
if you want both to look the same. Each `index.html` has a small script that sets the theme before first paint.

## EasyUI components (`src/components/ui`)

| App | Components |
|---|---|
| `web` | Button, Form, Login, Sign Up |
| `admin` | Button, Form, Login |

Installed with `npx shadcn@latest add Surajmaurya1/easyui/<name>` into a scratch folder, reviewed, then adapted.
Their markup, layout and spacing are EasyUI's. Changes:

- Hardcoded dark hex colours replaced by theme tokens, so they work in light and dark.
- Labels tied to inputs (`htmlFor` / `id`), errors linked with `aria-describedby`, first invalid field focused on submit.
- 44px controls, 14px input text, bigger show-password hit area, bigger switch.
- Login: removed GitHub, "Remember me" and the 6-character password minimum. Sign Up: removed GitHub, made the Terms
  checkbox optional (`requireTerms`), added a `topSlot` prop. One "Continue with Google" button.

To add another component: install it into a scratch folder, review it, adapt it the same way, and copy it into the
app that needs it. Components that two apps both need are copied into both.

## Deliberate differences from Save-Bite

Same structure, fixed weaknesses: no tokens in JavaScript memory, the admin app is a separate app (not a role inside
one SPA), admin sign-in uses its own server-checked endpoint, theme tokens instead of hardcoded colours (light and dark),
and accessible, labelled form controls.
