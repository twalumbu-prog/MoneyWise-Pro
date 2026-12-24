# Smart Import test library

103 invented files of the kinds Zambian small businesses keep, each with a written expected outcome.

| Command (from `apps/api`) | What it does |
|---|---|
| `npm run test:smart-import:files` | Runs every file through the real reader and rules, scores it against `catalogue.json` |
| `npm run test:smart-import:files -- C04 C05` | Only some files (by id prefix) |
| `npm run test:smart-import:files -- --file /path/to/file.xlsx` | Shows how any file is read. Nothing is saved or sent anywhere |
| `… --file /path --dump` | Shows the raw cells the reader found |
| `… --ai` | Also runs the photo and scan cases (uses OpenRouter credit) |

Scores: **RIGHT** matches the expected outcome. **ASKS** is not perfect, but the person is told. **WRONG** is a mistake nobody
is told about, the one that must stay at zero. **REFUSED** could not be opened. **NEEDS AI** is a photo or scan.

`generate.py` (Python with openpyxl, xlwt, reportlab, python-docx, Pillow) writes the files and the catalogue from the same
data, so the expected outcome never comes from the importer. Add a case there, then run it.

Real client files never go in this folder. Check them with `--file`, then add an invented lookalike (group M).
