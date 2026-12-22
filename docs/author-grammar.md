# Author grammar (shared by gmist and the Causal Map Garden)

This is the canonical contract for the markdown author syntax that **two**
renderers turn into the same styled HTML:

- **gmist** (TypeScript): the `applyGrammar` pipeline in `app/lib/slides-build.ts`
  (`convertBignums`, then `convertCallouts`, `convertSpans`, `convertImages`,
  `convertDivs`, with code spans masked), the single entry shared by the slide
  builder, the document `Preview` and the library thumbnails so the three cannot
  drift.
- **the Garden** (Python): `build_static_site.py` in the `19aCMgarden` project, a
  static site generator over an Obsidian vault.

Two codebases in two languages will drift unless pinned to one written spec. This
doc is that spec. It covers the **syntax** and the cross-renderer contract. It
does **not** restate the CSS class catalogue, which has a single home (see below).

Background and the staged plan to converge the two are in
`plans/garden-shared-styles.md`.

## Single sources (do not duplicate these elsewhere)

| Thing | Canonical home |
|---|---|
| House framework CSS + class catalogue | `app/styles/deck-base.css` (+ `app/styles/classes.json` manifest) |
| gmist converters | `app/lib/slides-build.ts` |
| Garden renderer | `19aCMgarden/build_static_site.py` |
| Brand palette (the colours themselves) | hub `CLAUDE.md`, "Corporate colours for Causal Map" |
| Class-vocabulary map + migration plan | `plans/garden-shared-styles.md` |

## The shared grammar

| Construct | Syntax | gmist | Garden | Agree? |
|---|---|---|---|---|
| Callout | `> [!type] Title` + `> ` lines | becomes `::: {.callout .callout-type}` | `.callout.callout-type` (+ foldable `<details>`) | type set agreed (below); colour buckets differ slightly |
| Numbered and lettered lists | `1.`, `1)`, `a.`, `a)`, `A)`, or `A.` with two spaces after it | yes: counts on from the first item whatever the later ones are typed as, and prints the delimiter as typed; letters need at least two items; a change of delimiter or case starts a new list (`app/lib/lists.ts`) | numbers only, printed with a full stop | converge if letters are wanted there |
| Inline span | `[text]{.class}` | yes | yes | yes |
| Fenced div | `::: {.class}` ... `:::` | full (any classes, nesting) | partial (heading/section classes) | converge in Phase 3 |
| Image attrs | `![alt](src){.class width=…}` | yes (capped to the slide by default; `.scale-*` or `width=`/`height=` overrides) | yes | yes |
| Table spacing and size | wrap the table: `::: {style="--cell-pad: 0.4em 1.4em"}` for cell padding, `::: {.scale-75}` for size | yes (deck default `0.2em 0.8em`, doc default `0.35em 0.75em`) | no | gmist-only |
| Citation | `[@key]` / bare `@key` + a `.bib` | inline APA + reference list | inline APA + reference list | yes |
| Footnote | `[^name]` in the text + `[^name]: the note` on a line of its own | documents: superscript number + the notes at the foot (`app/lib/footnotes.ts`); decks: shown as typed | yes (Python-Markdown `footnotes`), plus Obsidian's inline `^[text]` | reference form yes; inline `^[text]` is Garden-only |
| Math | `$…$`, `$$…$$` | yes | yes (MathJax) | yes |
| Mermaid | ` ```mermaid ` | yes | yes | yes |
| Icon | `:name:` (curated set) | inline SVG, inherits text colour (`app/lib/icons.ts`) | no | gmist-only; degrades to literal text elsewhere |
| Columns | see below | `::: {.columns}` wrapping child blocks (each child is a column) | `--- start-multi-column` | intentionally different |

## Callouts

Both renderers accept the full Obsidian/Quartz callout vocabulary. gmist styles
five colour buckets in `deck-base.css`; the wider type set is normalised onto
those buckets in `convertCallouts` (`CALLOUT_ALIAS`). This is **parity of colour,
not identity**: a file written for the Garden renders with a sensible colour in
gmist rather than a bare grey fallback.

| Bucket (colour) | Types that resolve to it |
|---|---|
| note (blue) | `note`, `info`, `cite` |
| info aliases (blue) | `abstract`, `summary`, `tldr`, `todo`, `question`, `help`, `faq` |
| tip (green) | `tip`, `success`, `done`, `check`, `hint` |
| warning (yellow) | `warning`, `caution`, `attention` |
| danger (pink) | `important`, `danger`, `error`, `alert`, `failure`, `fail`, `missing`, `bug` |
| quote (grey) | `quote`, `example` |
| unknown | any other `[!x]` falls to the neutral base `.callout` (grey) |

Two deliberate divergences from the Garden's grouping, kept because gmist already
styles these distinctly and they are not breakage:

- `important` and `hint`: the Garden colours these green (its tip bucket). gmist
  keeps `important` pink (its danger bucket) and only maps `hint` to green.
- `example`: the Garden colours it as info (blue). gmist keeps it grey (its quote
  bucket).

**Foldable callouts** (`> [!type]+` / `> [!type]-`): the Garden renders a
collapsible `<details>`. gmist tolerates the `+`/`-` marker and renders a normal
callout with the content always visible (it has no `<details>` form yet).

## Fenced divs and spans

`[text]{.class}` spans and `::: {.class}` ... `:::` divs carry Pandoc attributes
(`.class`, `#id`, `style=`, `width=`). gmist handles arbitrary classes and nested
divs. The Garden handles spans and a partial set of div classes today; bringing
its div handling up to arbitrary classes is Phase 3 in the migration plan, and is
the step that lets gmist's composable component classes (`.panel`, `.cards`,
`.chip`, `.bignum`, the colour axis) be authored in Garden files once their CSS
ships (Phase 2).

## Columns

The two column syntaxes are intentionally different and both stay supported:

- gmist: `::: {.columns}` wrapping child `:::` blocks (CSS flex). Each direct child is a column; set `width=` on a child for an uneven split (`width=60` and `width="60%"` are the same: a bare number is a percentage on a div or span and in `top=`/`left=`, and pixels on an image, as in Pandoc). No `.column` class is needed.
- Garden: the Obsidian multi-column plugin's `--- start-multi-column` fences,
  emitted as Bootstrap `.row` / `.col-md-*`.

A document that needs to render well in both should prefer simple top-to-bottom
flow; columns will not round-trip between the two.

## Step-by-step reveal (decks only)

- `.fragment` on a div, span or image reveals that one element on the next click.
- `.incremental` reveals each child of the box it marks on its own click, a list
  giving each top-level item its own click. On a fenced div it behaves as in
  Quarto (`::: {.incremental}` around a list); on a slide heading
  (`## Title {.incremental}`) the box is the whole slide except its title.
- Inside an incremental box, a child marked `.nonincremental`, `.fragment` or
  `.incremental` is left alone, as are speaker notes. Wrap anything that should
  be there from the start, such as a `{.brand}` logo, in `::: {.nonincremental}`.
- The rule is applied in the deck (`markIncremental` in `app/lib/slides-runtime.ts`)
  and mirrored over the source for the editor's cursor follow
  (`incrementalFragmentCount` in `app/lib/slide-cursor.ts`).

## Frontmatter settings (gmist decks and docs)

gmist reads a small set of YAML keys, top-level **or** nested under
`format: revealjs:` (both are matched). It replaced reveal.js's themes with its
own, so most other Quarto `format: revealjs:` keys are ignored.

| Key | Effect |
|---|---|
| `format:` | Makes the file a deck: `slides`, `slide` or `revealjs` (all equivalent), or the nested `format:\n  revealjs:`. Without it the file is a flowing document. Detected by `isSlideDeck` in `app/lib/slides-build.ts`. |
| `theme:` | gmist theme CSS: `causal-map` (default), `qualia`, `brutalist`, `editorial`, `blackboard`, `moonshot`, `handwritten`, `minimal`. An unknown value (e.g. an old reveal theme like `serif`/`black`) falls back to causal-map. Themes are plain files in `app/styles/themes/*.css`, resolved in `app/lib/themes.ts`, injected after `deck-base.css` and before any `css:`. The same theme CSS drives the document Preview, so a doc reads like its deck. |
| `footer:` | A global footer line shown on every slide (bottom-left). A deck with a footer or slide numbers adds 22px to every slide's bottom margin for them (the foot band), so `.align-bottom` and `.align-middle` content ends a full margin above the footer; `--foot-band` in the deck's CSS changes it. A slide too full for its area still runs down towards the footer, so trim it. |
| `slide-number:` | `true` (current/total) or a reveal format string like `c/t`. Reserves the foot band too. |
| `navigation-mode:` | The plain left-to-right default is recommended. `grid` makes it 2D (sections across, slides down) but is confusing, so it is discouraged; `vertical` also exists. |
| `css:` | A Drive stylesheet, layered after the theme so it overrides it. |
| `bibliography:` | A `.bib` for `@`-citations and the auto reference list. |

Ignored: `width`/`height` (the slide is fixed at 1280x720) and any other
reveal/Quarto key. `::: {.brand}` drops the theme's logo in the top-left corner,
Causal Map by default and the QualiaInterviews wordmark for the `qualia` theme; a
theme overrides `--brand-logo` (and `--brand-ar`) in `app/styles/themes/brand.css`.

## Colour tokens

Decision (Steve, 16 June 2026): **keep both token sets.** No forced merge. The
Garden's primary is a softer sage; gmist uses the documented corporate hexes.
Neither surface's colours change. Both sets are named here so the brand lives in
one view, but the canonical values stay in their source files (and the brand
itself in the hub `CLAUDE.md`).

| Role | gmist (`deck-base.css`) | Garden (`build_static_site.py`) |
|---|---|---|
| Brand green | `--cm-mint #00FFAF`, semantic green `#217a52` | `--cm-accent-primary #79bb93` |
| Teal | `--cm-blue #6DC4C8` | `--cm-accent-secondary #90c3c6` |
| Ink | `--ink #1a1a2e`, `--cm-dark #1F1F36` | `--cm-accent-ink #1f1f36` |
| Muted | `--muted #e8edf2` | `--cm-muted #6c757d` |
| Highlight yellow | `--cm-yellow #F7ED73` | `--cm-accent-highlight #f7ed73` |

## Renderer differences that are intended

- gmist has slide-only constructs with no Garden equivalent and no meaning in a
  flowing page: `.flare` animation, `.place` + `.top-`/`.left-` positioning,
  `.cascade-*`, deck chrome (`.title-page`, `.slide-breadcrumb`). `.caption-bar`
  (and its back-compat alias `.shot-cap`) is expanded by the slides converter to
  standard classes (`.bg-ink .left-0 .right-0 .bottom-0 .footer`), so every utility
  overrides it. Add more such aliases in `CLASS_ALIAS` (slides-build.ts).
- The Garden owns the whole site layer gmist lacks: sidebar, rightbar,
  breadcrumb, table of contents, search, backlinks, theme pages, PDF export, and
  the page-type styling (`.banner*`, `.rounded*`, `.paper-page`).
- On any class-name collision the Garden's version is canonical; gmist adapts.
- **Mermaid nesting.** The table above marks Mermaid `yes/yes`, but only the Garden
  renders a ` ```mermaid ` block nested inside a `::: {…}` panel or column: its
  `preprocess_mermaid_fences` plus a runtime promotion of any leftover
  `code.language-mermaid` to a `.mermaid` div catches it wherever it is authored. In a
  gmist document a fence inside a `:::` div is emitted as raw HTML before `marked` can
  tag it, so it shows as literal source. In gmist keep Mermaid at the top level of a
  slide or document, or use inline SVG inside panels.
