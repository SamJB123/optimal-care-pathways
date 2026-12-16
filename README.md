# Optimal Care Pathways

A collaborative content management system for Cancer Australia's Optimal Care Pathways:
the documents, structured by cancer type or by population group, that set the national
standard for cancer care. Drafters, reviewers and viewers work per pathway; shared core
content is written once and rendered in every pathway; published versions are served to
partner sites through a read-only API.

Built as a self-contained set of Cloudflare Workers so it can be handed over and deployed
on any Cloudflare account.

## Layout

| Path | What it is |
|---|---|
| `apps/cms` | The application worker: Solid + TanStack Start, live editing rooms, the D1 content database, the published API. |
| `apps/auth` | The sign-in worker, built from `@aicolab/better-auth` with its own D1. |
| `packages/*` | Git submodules of the shared libraries (`app-kit`, `better-auth`, `cloudflare`, `room-service`, `solid`, `ui-solid`). |
| `tooling/*` | Shared TypeScript and Biome configuration. |
| `patches/` | pnpm patches the packages depend on. |

## Working on it

```
pnpm install
pnpm auth:db:migrate:local   # once, and after better-auth bumps
pnpm cms:dev                 # http://localhost:3100 (spawns the auth worker alongside)
pnpm check-types
pnpm test
```

Cloning: `git clone --recurse-submodules`. After a pull that moves a submodule pointer:
`git submodule update`.

## Reading pathways together

Open a cancer pathway in **Published library**. Under **Read with population
pathways**, tick the populations in reading order and choose **Read together**.
With one eligible population, follow its link directly. Each pathway needs an
edition published in the CMS template. An imported print edition alone cannot
be combined.

Shared text appears once, including matching bullets, checklist items and
resources in boxes with the same heading and introduction. A name above or
beside an item identifies the pathway it comes from. The cancer pathway sets
the heading order. Additional headings stay under their parent.

- Choose a step and **Read one section** to focus on that heading, its
  subsections and their references. **Copy the link** keeps this selection.
  **Full pathways** returns to the corresponding heading.
- Open a step’s **Quick guide** and switch between pathways or **All pathways**.
  Tabs change the screen. Printing includes all selected pathways for the
  current step or for **All steps**.
- On a phone or tablet, tap **Contents** to jump to a step or heading.
  If a table says **Scroll sideways to see all columns**, swipe across the
  table. With a keyboard, tab to the table and use the left and right arrows.

### Links and partner API

The page is `/p/{cancer}/with/{population}`. Use a comma-separated list of
population slugs for multiple selections. Append `?section=1.1` for one
pathway section or `?guide=true&step=1` for one step of the guides.

`GET /api/v1/composed/{cancer}/{population}` (also `get_composed`) accepts
`part=front`, a step from `1` to `7`, `back` or `guide`. Omit `part` for the
full reading without the guides. Use `section` with an address from that
outline to include the heading and its descendants. For example,
`?part=1&section=1.1&format=json` selects Prevention in a pathway with that
address. References keep their numbers within the full reading or guide.

Markdown and HTML include source labels. For `format=json`, read `headings`
for the contributors’ headings and `groups` for runs of blocks. Each group has
a zero-based `start`, a `count` and the contributing `pathways` in selection
order. These ranges index both `blocks` and `content.content`. A block’s
optional `rowGroups` index its own `content` array, including header rows.
Show the pathway names above a contribution when it belongs to only some
of the selection. `alsoIn` records whole-block matches. Check `notes` for
omissions and variations.

## Dependencies follow the monorepo

The packages under `packages/` are the aicolab-portal monorepo's, pinned to the commits it
runs, and they are validated only against that monorepo's lockfile. A fresh resolution of the
same catalog drifts hundreds of packages past those versions and breaks things one at a time
(the Solid compiler, biome's rules, better-auth's schema check, a second zod).

So `pnpm-lock.yaml` here is seeded from the monorepo's, and pnpm resolves only what this repo
adds. After the monorepo does a dependency sweep and bumps the submodules:

```
cp ../aicolab-portal/pnpm-lock.yaml pnpm-lock.yaml
rm -rf node_modules && pnpm install
```

The exact pins in `pnpm-workspace.yaml` record the traps that were hit and hold even if the
lockfile is ever regenerated.

Local sign-in uses email and password, enabled by `apps/auth/.dev.vars` (copy the example).
