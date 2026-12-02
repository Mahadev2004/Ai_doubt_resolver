# Third-party notices and source provenance

Prepared 1 December 2026 for Cly Tutor Voice 1.0.0. Keep this file and `docs/licenses/` with the distributed package, including when distributing its built frontend. Each third-party component retains its own license; this notice does not relicense it.

## User-provided Cly code and assets

The Cly orb, launcher/panel components and associated interface styling were reused or adapted from the user-provided `cly-code-export-2026-12-01.zip`. The export README identifies `clymber-web` commit `833cc236` as its source. The orb image at `public/ai-companion/cly-orb.png` is from that export.

The package uses those user-provided materials for the user's requested Cly integration. No independent public license or additional ownership grant is asserted for them. The demo question data was carried forward from the user's existing 15-question tutor materials; it was not licensed by or copied from Mark-LVII. This notice does not establish publication rights to the original exam material.

## Mark-LVII was reviewed, not incorporated

Reference repository: <https://github.com/FatihMakes/Mark-LVII>, snapshot `752ff618a4e6a4bf2e675866b993071d739cfce2`.

Its LICENSE states CC BY-NC 4.0 and excludes commercial use. The product runtime contains no copied Mark code, system prompts, interface or assets. Its review informed the feature comparison; the Gemini relay was independently implemented for Cly using Google's public API documentation. No endorsement or commercial permission from Mark's author is claimed.

Reference license: <https://github.com/FatihMakes/Mark-LVII/blob/752ff618a4e6a4bf2e675866b993071d739cfce2/LICENSE>.

## Runtime and frontend components inspected

Versions below were read from the installed packages used to build this delivery. Their license files were read and copied into `docs/licenses/`. The lockfile records the full installation graph.

| Component | Version | Relevant use | License/notice included |
|---|---|---|---|
| React | 19.3.1 | Browser component runtime | MIT; `docs/licenses/react-LICENSE.txt` |
| React DOM | 19.3.1 | Browser rendering/portals | MIT; `docs/licenses/react-dom-LICENSE.txt` |
| Scheduler | 0.28.0 | React DOM runtime dependency | MIT; `docs/licenses/scheduler-LICENSE.txt` |
| Lucide React | 1.85.0 | Interface icons | ISC plus the upstream Feather MIT notice; both retained in `docs/licenses/lucide-react-LICENSE.txt` |
| KaTeX code | 0.19.1 | Math rendering and stylesheet | MIT; `docs/licenses/katex-LICENSE.txt` |
| KaTeX font files | From KaTeX 0.19.1 | Math fonts emitted into `dist/assets/` | SIL Open Font License 1.1; see the separate font notice below |
| ws | 8.23.1 | Node WebSocket server/upstream connection | MIT; `docs/licenses/ws-LICENSE.txt` |
| Tailwind CSS | 3.4.19 | Generated utility/preflight CSS | MIT; `docs/licenses/tailwindcss-LICENSE.txt` |
| Vite | 8.4.0 | Build pipeline and injected frontend helper code | Vite's complete published `LICENSE.md`, including its own bundled-dependency notices, retained as `docs/licenses/vite-LICENSE.md` |

Primary project pages: [React](https://github.com/facebook/react), [Lucide](https://github.com/lucide-icons/lucide), [KaTeX](https://github.com/KaTeX/KaTeX), [ws](https://github.com/websockets/ws), [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss), [Vite](https://github.com/vitejs/vite).

## KaTeX fonts have a separate license

The JavaScript package's MIT license must not be treated as the only font notice. The actual installed TTF files were inspected: all 20 font faces embed **SIL OFL 1.1** notices in their font name tables. Their copyright statements identify Design Science, Inc. (2009–2010) and Khan Academy (2014–2018), with the relevant KaTeX reserved family name.

The fonts are shipped without changes to their contents; the build gives the asset files cache-busting filenames. The supplied families are KaTeX_AMS, KaTeX_Caligraphic, KaTeX_Fraktur, KaTeX_Main, KaTeX_Math, KaTeX_SansSerif, KaTeX_Script, KaTeX_Size1, KaTeX_Size2, KaTeX_Size3, KaTeX_Size4 and KaTeX_Typewriter, in the available styles/formats from the package.

- Full OFL text, copyright statements and reserved names: `docs/licenses/katex-fonts-OFL-1.1.txt`.
- Inspected font names, embedded notices and SHA-256 values: `docs/licenses/katex-font-metadata.json`.
- Official license source: <https://openfontlicense.org/documents/OFL.txt>.
- KaTeX font documentation: <https://katex.org/docs/font>.

The application uses operating-system sans-serif fallbacks for its ordinary UI text. A CSS fallback name such as Montserrat does not imply that a Montserrat font file is bundled; no separate Montserrat font files were included in this package.

## Development tools and scope of this review

`package.json` and `package-lock.json` also declare TypeScript, tsx, Playwright, PostCSS, Autoprefixer, type definitions, the Vite React plugin and their dependencies. Those tools are installed by npm for build/test work; the package does not vendor `node_modules` or a Playwright browser binary. Their installed packages carry their own license files.

This review inspected the runtime/frontend notices listed above, the font metadata and the direct development dependency declarations. It is **not** a claim that every transitive development dependency or every possible production deployment has received a complete license audit. If dependencies or bundled assets change, refresh this notice and retain their applicable license files. Vite's included aggregate notice is preserved intact rather than selectively reinterpreted here.

The Node runtime and Google's hosted models are not bundled. Gemini access is governed by the service terms associated with the configured project; no Google model weights, voices or service credentials are redistributed in the ZIP.
