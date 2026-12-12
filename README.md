# MOD STUDIO

An independent FiveM collection and creator workspace. Obsidian glass surfaces, quiet motion, a custom sign-in and a live Discord message preview.

- **Collection:** https://tysoncca.github.io/modstudio/
- **Creator login:** https://modstudio-discord.onrender.com/login
- **Community:** https://discord.gg/4xsXZFhyDQ

## The two deployments

GitHub Pages serves the public website and `catalog.json`. The separate Render service runs `backend.mjs`, the custom login and the authenticated Discord publisher. A single repository supplies both deployments.

| Area | Files | Behavior |
| --- | --- | --- |
| Public collection | `index.html`, `site.css`, `site.js`, `catalog.json` | Search, filters, release pages and before/after comparison |
| Creator login | `login.html`, `login.css`, `login.js` | Custom username/password form, accessible errors, password visibility and loading state |
| Creator workspace | `studio.html`, `style.css`, `studio.js`, `advanced.js` | Local drafts, templates, custom blocks and Discord preview |
| Local data | `demo-api.js`, `catalog-export.js` | Browser storage, draft export and public catalog export |
| Authenticated publisher | `backend.mjs`, `live-api.js` | Sessions, guild channel selection and Discord Components V2 messages |
| Draft comparison | `compare.html`, `compare.js` | Local preview of published draft entries |

On GitHub Pages, the creator workspace is explicitly a local demo. The main website's **Creator Login** goes to the real Render login. Loading the login HTML on static hosting shows a link to the real login instead of accepting credentials.

## Run locally

Use Node.js 22 or newer. There are no package dependencies or build tools to install.

Set these variables in the process environment or your host's secret settings:

| Variable | Purpose |
| --- | --- |
| `ADMIN_USER` | Creator username; defaults to `admin` |
| `ADMIN_PASSWORD` | Creator password, at least 16 characters |
| `DISCORD_GUILD_ID` | The single Discord server used by this publisher |
| `DISCORD_BOT_TOKEN` | Token for the server's own bot |
| `PORT` | Listening port; defaults to `3000` |
| `PUBLIC_ORIGIN` | Optional canonical HTTPS origin for a custom domain |

```bash
npm start
npm test
```

The login works with the two admin variables alone. Publishing requires the Discord variables plus the bot's channel permissions. Keep credentials in the hosting provider's secret environment, never in the frontend or this public repository.

Render uses the existing build command `node --check backend.mjs` and start command `node backend.mjs`. The server binds to `0.0.0.0` and exposes `GET /health`. On Render, HTTPS session cookies are enabled from platform environment settings.

## Login and session behavior

- `/login` is a custom application page. There is no browser Basic Auth prompt.
- Successful sign-in creates a random, server-validated session. Its cookie is HttpOnly, SameSite=Lax and Secure on Render.
- Sessions expire after 12 hours. Logging out revokes the current session. A server restart also ends sessions.
- Mutating authenticated requests require a session-specific CSRF token and an allowed origin.
- Login attempts and request bodies are bounded. The server never returns stored passwords or the bot token.
- Protected pages redirect to the login when needed; API requests return a JSON 401.

Drafts retain the existing `mod-studio-pages-demo-v1` browser storage key. They stay in the browser in which they were created, including after logout or a server restart. They are **not** a shared server database or a cloud backup. Export important work before clearing browser data or moving to another device.

## Publish a Discord message

1. Sign in to the creator workspace.
2. Create a message or mod release, pick a template if useful, and customize its content, accent, images and blocks.
3. Check the Discord preview. Use public HTTPS URLs for images and downloads.
4. Load the server channels or enter a channel ID from the configured server.
5. Publish. The result links to the message on Discord.

The publisher sends messages only to the configured guild. Automatic mention parsing is disabled. Up to 12 custom blocks are accepted within Discord's message limits; overly long or overfilled messages produce an explicit error. The preview approximates Discord's layout; Discord determines the final rendering.

Scheduled sends, tickets, role-based download access, file hosting and editing an already published Discord message are not connected in this deployment. The interface does not present these as working primary actions.

## Publish a real mod to the public collection

1. Create a mod draft with a title, version, category, installation notes, rights information and public HTTPS image/download links.
2. Mark it for the catalog and save it.
3. Export the public catalog from the workspace. Review its contents and merge it with existing releases in `catalog.json`.
4. Commit the reviewed catalog to `main`. Every release gets a link such as `?mod=YOUR_ID#collection`.
5. For a meaningful before/after comparison, use two images with identical camera angle and aspect ratio.

The catalog starts empty until real mods are added. No releases, download counts or community statistics are invented. Role-restricted drafts are excluded from the public export.

Illustrative catalog entry; replace the example URLs and values before publishing:

```json
{"mods":[{"id":"my-release","title":"My release","category":"Graphics","version":"1.0.0","date":"2026-12-12","description":"Description","featured":true,"tags":["Graphics"],"before":"https://example.com/before.webp","after":"https://example.com/after.webp","download":"https://example.com/release.zip","requirements":"Requirements","license":"License"}]}
```

## Accessibility and verification

The interface supports keyboard navigation, visible focus, native comparison sliders, labeled inputs and reduced-motion preferences. Ambient effects and transitions are progressive enhancements; content remains available without the motion effects.

The Node test suite verifies authentication, session expiry, cookie configuration, logout, CSRF/origin enforcement, rate limiting, body limits and guild-scoped publishing using a local Discord stub. It never uses production credentials or sends real Discord messages.
