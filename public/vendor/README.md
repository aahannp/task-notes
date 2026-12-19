# Vendored

Third-party code kept in the repo on purpose, so the app works offline and
nothing is fetched from a CDN at runtime.

| file | version | why |
|---|---|---|
| `mermaid.min.js` | 11.17.2 | Renders ```mermaid diagrams in documents. Loaded lazily — only when a document actually contains one. |
| `monaco/` | 0.57.0 (`min/vs`, MIT — `monaco/LICENSE`) | The editor in the pad (`/pad`). Trimmed, see below. |
| `katex/` | 0.16.47 (MIT — `katex/LICENSE`) | Typesets `$…$` and `$$…$$` math in notes. Loaded lazily by `MdRender.loadKatex()` — only when a note has math. Trimmed, see below. |

Pinned deliberately: update by replacing the file and changing the version
here, never by pointing at a range.

## Monaco, trimmed

`monaco/vs` is `monaco-editor@0.57.0`'s `min/vs` with two things left out,
which takes it from 25 MB to 5.7 MB:

- `nls/lang/` — the non-English UI translations. The app is English.
- The TypeScript, JSON, CSS and HTML language-service workers
  (`assets/{ts,json,css,html}.worker-*.js` and `language/*/*.worker.js`).
  They power type errors, hovers and formatting — not colouring, which comes
  from `basic-languages/` and runs on the page. `pad.html` switches every
  worker-backed feature off with `setModeConfiguration`, so Monaco never
  asks for them; the 0.2 KB `vs/*.worker-*.js` stubs stay because the editor
  bundle imports them at start-up.

To update: `npm pack monaco-editor@<version>`, copy `package/min/vs` over
`monaco/vs`, delete the same files again, open `/pad`, switch through every
language, and check the console stays empty.

## KaTeX, trimmed

`katex/` is `katex@0.16.47`'s `dist/katex.min.js` and `dist/katex.min.css`,
the `woff2` fonts from `dist/fonts/` and the licence — 0.6 MB. The `.woff`
and `.ttf` fonts, `contrib/` and the source are left out: the stylesheet
lists `woff2` first and every browser the app runs in reads it, so the
others are never asked for.

To update: `npm pack katex@<version>` in a scratch folder, copy those files
over `katex/`, change the version here and `KATEX_VERSION` in
`public/editor/md-render.js`, then open a note with `$x^2$` in it and check
the math renders and the console stays empty.
