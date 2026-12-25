# ADR 0012: Who may put Atlasdraw in a frame

- **Status:** Accepted 2026-07-05, rewritten 2026-12-24

## Decision

`/embed` may be framed by any site. Every other page may be framed only by its own origin, because the editor holds the user's maps and a hostile page could trick clicks into it.

- `code/apps/atlas-app/nginx.conf` sends `Content-Security-Policy: frame-ancestors`. `EMBED_FRAME_ANCESTORS` (default `*`) limits who may embed, for example `"https://news.example https://blog.example"`.
- It is not `X-Frame-Options`, because that header cannot hold a list of sites.
- The rest of the policy is a `<meta>` in `index.html`. A `<meta>` cannot set `frame-ancestors`.

GitHub Pages cannot send a header, so any site can frame the published editor. This is accepted: a static host gives no way to prevent it.
