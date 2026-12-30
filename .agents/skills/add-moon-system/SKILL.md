---
name: add-moon-system
description: >-
  Add a new moon (or any SPICE body) to AstroPlayground end-to-end — the
  repeatable NAIF-kernel-wiring recipe. Use whenever a body needs to start
  rendering: find the current kernel name on NAIF, verify it actually carries
  the bodies + epoch you need (not just what its .cmt claims), download it, wire
  it into the three files that must stay in sync (the Kernels manifest, the
  meta-kernel, and seeds.exs), re-seed, and verify it renders. Triggers: "add a
  moon", "seed a new body", "wire up a kernel", "add <moon/system> to the app",
  "why isn't <body> showing up", "which moons does <kernel> actually cover",
  "the kernel name 404s / was renamed".
---

# Add a moon system (NAIF kernel → rendered body)

A body renders only when **four things agree**: a kernel on disk carries its
ephemeris, the meta-kernel `furnsh`es that kernel, the manifest knows to download
it, and the seed script inserts the body + an orbit. Miss one and you get a
silent skip (the system view try/catches each body) or an `empty`/`lone`
manifest status. This skill is the ordered recipe that keeps all four in sync.

Prereqs: the Docker stack (`docker compose up`), and for the final check the
**verify-render** skill. Kernels under `priv/kernels/` are **gitignored and
disposable** — you commit *references* to a kernel, never the binary.

## The four wiring points

| # | File | What you add |
|---|---|---|
| 1 | `lib/astro_playground/kernels.ex` → `@files` | the `.bsp` path (+ its `.cmt`/readme as optional provenance) — the download manifest |
| 2 | `priv/kernels/meta_kernels/meta_kernel.tm` → `KERNELS_TO_LOAD` | a `'$KERNELS/spk/satellites/foo.bsp',` line so SPICE loads it |
| 3 | `priv/repo/seeds.exs` → body insert | a `%SpiceObject{...}` per new body, bound to a var |
| 3 | `priv/repo/seeds.exs` → orbit insert | a `%Orbit{barycenter: <planet>_bc, orbiting: <var>}` per body |
| 3 | `priv/repo/seeds.exs` → texture (optional) | a `Seeds.Tex.*` line if real imagery exists |
| 4 | `BODIES.md` | an entry: SPICE id, texture, fidelity, provenance |

1 and 2 are the same name in two places (the manifest downloads it; the
meta-kernel loads it). 3 is three inserts in one file. 4 is documentation.

## Step 1 — Find the kernel and PROVE it covers your bodies

NAIF renames/supersedes filenames constantly, and **a newer file is not always a
superset** (ura116xl dropped Uranus's five majors; nep105 has Nereid but not
Triton; sat45x/sat459 are supplements with no majors). The `.cmt` comment file
can also mislead — it lists moons in its constants table that the file has **no
ephemeris segment for**. So don't trust names or `.cmt` bodies; confirm against
the actual file.

1. Browse `https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/satellites/`
   and its `a_old_versions/` sibling for the current name (the majors often live
   in an *older* file — `sat427`, `ura111`).
2. Skim coverage cheaply first: every `foo.bsp` has a `foo.cmt` at the same URL.
   `grep -A15 'Bodies on the File'` lists claimed bodies; also confirm the
   timespan covers the render epoch (~2026).
3. **Download the candidate** (gitignored, so this commits nothing) and probe its
   *real* segments with the helper below — this is the ground truth:

```bash
docker compose run --rm app mix run -e \
  'AstroPlayground.Kernels.get_file("spk/satellites/foo.bsp")'
.claude/skills/add-moon-system/scripts/coverage.sh spk/satellites/foo.bsp
```

`coverage.sh` lists only the NAIF ids with an actual SPK segment and each one's
coverage window (via `spkobj`/`spkcov`). The bodies you want must appear here,
with a window spanning the epoch — *that* is what will render.

> For checking a newer version of a kernel you **already** use, prefer
> `mix astro.kernels.check` (and adopt with `mix astro.kernels.upgrade OLD NEW`);
> it automates the superset+epoch comparison. This step is for a *new* family.

## Step 2 — Wire the manifest + meta-kernel (points 1 & 2)

Add the `.bsp` to `@files` in `lib/astro_playground/kernels.ex` (grouped with the
other satellite SPKs; add a comment naming the bodies it carries, like the
neighbours). Add its `.cmt` on the next line as optional provenance if one exists.

Add the matching load line to `KERNELS_TO_LOAD` in `meta_kernel.tm`:

```
'$KERNELS/spk/satellites/foo.bsp',
```

Keep the path identical in both. (If the kernel lives in `a_old_versions/`, the
path includes that segment in both places — see `sat427`/`ura111`.)

## Step 3 — Seed the bodies, orbits, and textures (point 3)

In `priv/repo/seeds.exs`, under `# moons (aka satellites)`, add one insert per
body (NAIF moon id = planet × 100 + n, e.g. Saturn 60x, Uranus 70x). `name` is
the display name; `spice_name` is the NAIF body name (usually identical — Luna is
the exception, `spice_name: "Moon"`):

```elixir
# // <planet>
hyperion = Repo.insert! %SpiceObject{ name: "Hyperion",
  spice_id: 607,
  spice_name: "Hyperion",
  type: :satellite }
```

Under `# orbits`, tie each body to its **planet barycenter** var (`saturn_bc`,
`uranus_bc`, …; the planet itself also orbits its barycenter):

```elixir
Repo.insert! %Orbit{ barycenter: saturn_bc, orbiting: hyperion,
}
```

Texture is **optional and honest** — only add a `Seeds.Tex.*` line if you have
real imagery, and set `fidelity:` truthfully (`:real` / `:partial` /
`:synthetic`). Pick the helper by provenance: `sss` (Solar System Scope, CC BY —
attribution is legally load-bearing), `usgs` (mission-derived, public domain,
takes a mission arg), `schenk` (Cassini enhanced-colour Saturn moons). A body
with no texture still renders (bland sphere); don't invent imagery to fill a gap.

## Step 4 — Re-seed, document, verify

```bash
docker compose run --rm app mix ecto.reset       # drop + re-seed (re-reads @files,
                                                 # regenerates render_manifest.json)
docker compose run --rm app mix astro.doctor      # required kernels on disk + seed counts
docker compose run --rm app mix astro.manifest --check   # CI gate: non-zero if any system 'empty'
```

`ecto.reset` re-runs `Kernels.fetch/0` (downloads the new `.bsp` if absent) and,
as its last step, regenerates the committed `priv/render_manifest.json` that the
grouped home page reads. The barycenter's `status` should be `ok` (multiple
bodies with orbital extent), not `lone` or `empty`.

Spot-check the ephemeris directly (observer = planet barycenter NAIF id):

```bash
docker compose exec app python3 -c "import spiceypy as s; \
  s.furnsh('priv/kernels/meta_kernels/meta_kernel.tm'); \
  print(s.spkezr('607', s.str2et('2026-01-01'), 'ECLIPJ2000','NONE','6'))"
```

Then **use the verify-render skill** to screenshot the system view
(`/barycenters/:id` — Saturn is DB id 7, Uranus 8, Neptune 9, Pluto 10; DB id =
NAIF barycenter id + 1), `follow` the new body, and `Focus body` to actually see
it. Document the body in `BODIES.md`.

## Step 5 — Commit (references only)

Commit the three tracked files (+ `BODIES.md` and the regenerated
`render_manifest.json`). **Never** commit the `.bsp` — it's gitignored and every
environment re-downloads it from the manifest.

```bash
git add lib/astro_playground/kernels.ex \
        priv/kernels/meta_kernels/meta_kernel.tm \
        priv/repo/seeds.exs BODIES.md priv/render_manifest.json
```

## Gotchas

- **Silent skip:** `BarycenterModel` loads each body in try/catch, so a body with
  no ephemeris just doesn't appear — no error. If a seeded body is missing from
  the render, it's almost always Step 1 (kernel doesn't actually carry it) or a
  path mismatch between the manifest and the meta-kernel.
- **The `.cmt` lies about coverage.** Its constants table lists moons the file has
  no segment for. `coverage.sh` (`spkobj`) is the only trustworthy answer.
- **Majors hide in `a_old_versions/`.** The newest same-family file is often a
  narrow supplement (irregulars/provisionals only). Check the old versions too.
- **Barycenter vs planet id:** moons orbit the *planet barycenter* var in seeds
  (`saturn_bc`), and SPICE observer is the planet's NAIF id (Saturn 6, Uranus 7).
  DB barycenter id (for the `/barycenters/:id` route) is that id **+ 1**.
- **Kernel changes need no app restart** — each Python invocation `furnsh`es the
  meta-kernel fresh. But a new body needs a **re-seed** to appear in the DB/API.
