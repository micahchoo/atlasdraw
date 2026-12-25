# Atlasdraw

A static web app: draw on a map, send the map as a link. There is no server
(`docs/architecture/adr/0021-the-link-is-the-map.md`). `PRD.md` says who it is
for and what is frozen; read it before you add a feature.

The code is in `code/`, a Yarn 4 workspace. Run every `yarn` command from
there. `code/CLAUDE.md` holds the layout, the commands and the package rules.

ADRs are in `docs/architecture/adr/`, one series with gaps. A number that is
missing there was superseded and lives in `git log`. The same is true of
`ISSUES.md`, `DEADWOOD.md`, the tech spec and the phase plans, which some code
comments still name.

A push to `main` deploys the public site after CI passes.

## Scoped rules

`.claude/rules/*.md` hold path-scoped knowledge. A rule's `paths:` frontmatter
(a glob list) decides when it loads; a rule without `paths:` loads in every
session. Narrower paths win a conflict.

Write a rule when you learn something a reader of the file cannot see: a
contract with consumers elsewhere, a security boundary, a migration in
progress, a measured hazard. Give it `paths:` for the narrowest directory that
holds every affected file, and `source: hand-written`. Delete a rule whose
paths no longer match any file.
