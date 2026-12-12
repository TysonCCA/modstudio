# MOD STUDIO — Web Edition

Public collection: https://tysoncca.github.io/modstudio/
Community: https://discord.gg/4xsXZFhyDQ

## Site structure
- index.html — public landing page and shared catalog, including search, category filters and release detail links.
- catalog.json — public source of truth for releases; starts empty until real mods are added.
- site.js / site.css — public catalog, comparison slider and responsive layout.
- studio.html — local-only creator demo (not a private admin panel).
- compare.html — local-only catalog preview.
- catalog-export.js — exports explicitly published, non-exclusive local drafts as public catalog JSON.

## Publish a real mod
1. Open studio.html, create a mod, provide title, version, category, installation notes, rights and public HTTPS image/download links.
2. Select the local catalog checkbox and save.
3. Export the public catalog from the sidebar. Review it for private content, URLs, licensing and existing releases. Merge rather than overwrite existing entries unintentionally.
4. Commit the reviewed catalog.json to main. Each release has its own link: ?mod=YOUR_ID#collection.
5. For a comparison use two images with identical camera angle and aspect ratio.

Example of a valid catalog entry (illustrative only; replace every placeholder before committing):
```json
{"mods":[{"id":"my-release","title":"My release","category":"Graphics","version":"1.0.0","date":"2026-12-12","description":"Description","featured":true,"tags":["Graphics"],"before":"https://example.com/before.webp","after":"https://example.com/after.webp","download":"https://example.com/release.zip","requirements":"Requirements","license":"License"}]}
```

## Hosting and security
GitHub Pages: Settings → Pages → Deploy from a branch → main → /(root).
Do not commit bot tokens, passwords, private downloads, role-gated file links or private user information. Any content in this public repository is public even if hidden in the UI.
The studio saves drafts to browser localStorage. Discord sending, authenticated downloads, tickets, roles, uploads, analytics and scheduling require the original separate Node.js backend. They are not active in this static edition. No fabricated downloads or community statistics are shown.
Use only assets you have rights to publish. Check whether an imprint/privacy notice is necessary before public or commercial operation.
