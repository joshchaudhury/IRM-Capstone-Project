# IRM Program Guide

A responsive React chatbot that answers questions about the Carleton University / Algonquin College Information Resource Management (IRM) program. It's for anyone: prospective students, current students, families, or anyone researching the program.

## Prototype behavior

- Uses an approved source set for IRM program, course, admissions, co-op, and career answers
- Includes privacy and outside-scope guardrails
- Returns clickable source links with answers
- Includes thumbs up and thumbs down feedback stored in browser local storage
- Falls back to the IRM program contacts when a question has no strong approved-source match
- Saves conversations under **Recent chats** in the browser's local storage (`irm-guide-chats`, up to 50), so they can be reopened and continued after a reload. Each chat can be deleted, or all at once with "Clear all". Nothing is sent to a server.

## Where answers come from

Answers are built from the public IRM pages on [bitdegree.ca](https://bitdegree.ca/index.php?Program=IRM), following the site's own section headers:

| Section ("Browse a section" on the welcome screen) | Source page(s) |
| --- | --- |
| Overview | `?Program=IRM` |
| Program Details | `&Section=Details` |
| Careers | `&Section=Careers` |
| Admissions | `&Section=Admissions` |
| Schedule | `&Section=Schedule&Page=Year1`–`Year4` (Fall and Winter) |
| Courses | `&Section=Courses&Page=List`, every course's detail page, and Course Outlines |
| Contact | `?Program=BIT&Section=Contact` (IRM entries only) |

`scripts/scrape-irm.mjs` downloads those pages and saves them to `src/data/irmKnowledge.json`:

- section text split into chunks by heading
- every course's description, campus, prerequisites, and lecture and tutorial times
- the year-by-year program map

`src/lib/answerEngine.js` answers from that file in the browser. It handles requests in this order:

1. privacy and out-of-scope guardrails
2. course lookups by code or title
3. year and term course lists or timetables
4. whole-section summaries for the "Browse a section" buttons
5. ranked keyword search (BM25) across all sections

If nothing matches strongly enough, it points the student to the IRM contacts.

Refresh the data whenever the site changes, then rebuild:

```bash
npm run scrape
npm run build
```

## Future backend architecture

The prototype can be connected to the planned FastAPI architecture:

- `POST /chat` receives a student question and returns an answer with sources
- `POST /feedback` stores answer ratings and metadata
- A retrieval step searches 3 to 5 knowledge-base chunks
- Gemini remains a replaceable answer-generator provider behind one configuration setting
- Personal information and out-of-scope requests are checked before generation
- Answers and source links are logged for evaluation

## Run locally

Requires [Node.js](https://nodejs.org/) 20.19 or newer (developed with Node 24).

```bash
git clone https://github.com/joshchaudhury/IRM-Capstone-Project.git
cd IRM-Capstone-Project
npm ci        # installs the exact package versions in package-lock.json
npm run dev
```

Open the local URL shown by Vite, usually `http://localhost:5173/`.

Line endings are kept as LF on every operating system by `.gitattributes`, so the code looks the same for everyone who clones it.

## Build

```bash
npm run build
```
