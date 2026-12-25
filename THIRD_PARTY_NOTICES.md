# Third-party notices

NOESIS's original application code, illustrations and original fictional study material are distributed under the MIT license.

NOESIS depends on Mozilla PDF.js, exact npm package **pdfjs-dist 6.5.438**. PDF.js is distributed under Apache License 2.0; see [PDF.js license](LICENSES/PDFJS-LICENSE.txt) and the [upstream project](https://github.com/mozilla/pdf.js).

The installed PDF.js package also includes third-party CMaps, standard fonts, ICC profiles and optional WebAssembly components with separate license notices. The license texts shipped in the exact pinned package are retained under [LICENSES](LICENSES/). PDF.js itself and its binary assets are not vendored in this repository; installation obtains the package from npm according to the lockfile. NOESIS uses the PDF.js display/worker modules for local text extraction and does not render or execute document content.

Optional local Ollama integration calls its documented local API only after explicit user consent. Ollama and model weights are not bundled; their own licenses and terms apply. See [Ollama's local API documentation](https://docs.ollama.com/api/generate).