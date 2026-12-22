---
name: website
description: Prompter's public website in docs/ (GitHub Pages), not the app's window - "better seo", "shows up when people google", "natural traffic", "the website", "github pages", "landing page", "auto detect the right download", "download button", "preview images", "social preview", "add a guide page", "update the description". How to add a page, change the download button, take pictures, publish and check it, and the traps.
argument-hint: "[what to change on the site]"
---

# website

https://roe69.github.io/prompter/ is static HTML served from `docs` on `main`. A push publishes nothing by itself:
`.github/workflows/pages.yml` ("Website") publishes daily when `docs/` differs from what is live, or at once with
`gh workflow run pages.yml -R roe69/prompter --ref main`. A push to `main` releases no app build either.

## Where things live
- `docs/index.html`, one folder per search-intent page (`<name>/index.html`), `docs/style.css`, `docs/sitemap.xml`,
  `docs/icon.png`, `docs/social-preview.png`.
- `docs/download.js`: the download button. It detects OS and CPU, offers a menu of every build, and gives a Mac the
  one-line Terminal install. `BASE`, `APP` and `BUILDS` at the top must match the release asset names (check each with
  `curl -sIL`).
- `docs/os-icons.svg`: symbol sprite (win, mac, linux, copy, check, chevron).
- The `.md` guides in `docs/` belong to the repository: pages link to them on GitHub.

## Recipes
- **New page**: copy a sibling folder. Own title, meta description, canonical, og tags and FAQPage JSON-LD; add it to
  the sitemap, the nav of every page and a card on the home page. Claim only what the README, guide or FAQ backs up.
- **Pictures**: owner rule, nothing from the owner's desktop or PC. Use a private copy with made-up data
  (`scripts/dev-instance.js`).
- **Verify**: serve `docs/` with `python3 -m http.server` on 127.0.0.1 and screenshot it with Playwright (install it in a
  scratch folder): the default user agent with the menu open, and a Mac Safari one for the Terminal command. After the
  push dispatch the Website workflow, watch it, then `curl` each URL for 200.

## Traps
- Changed the stylesheet or a script: bump `?v=N` on every page's link and script tag. Pages caches assets for 10
  minutes, and a new script on the old stylesheet drew full-width icons; icons carry width and height for that reason.
- Prompter is an app for every coding agent: never describe it as Claude Code only. Owner rule, no provider bias: name a
  provider only in a list with the others or in a per-provider table, page addresses carry no provider name, and the
  footer says "not affiliated with any AI provider".
- Owner rule: the site and its icon use the app's own theme colours, never an invented palette.
- Owner taste: the download menu is one flat list (no per-OS headers), no per-OS links in the top nav, no glows,
  gradient trims or accent stripes, "clicks" not "taps", 7-bit ASCII and no HTML entities.
- The Mac one-line install is unverified on a real Mac; the app name inside the .dmg must match `APP`.
- Google lists the site only once it is in Search Console with its sitemap (the owner's account).

## Keep this current
If you had to search for something this skill should have told you, or found a line here wrong, fix this file
before the turn ends. Keep it a playbook: paths, steps, traps. No history, and delete what a new line replaces.
