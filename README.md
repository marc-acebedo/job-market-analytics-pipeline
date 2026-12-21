# Job Market Analytics Pipeline

An automated pipeline, built in **Google Apps Script**, that collects data analyst job postings in the Barcelona area every day, removes duplicates, uses the **Gemini API** to turn each posting into structured data, and scores it with a fixed, transparent rubric. Results are stored in **Google Sheets** and summarised in an anonymised dashboard.

**Live dashboard:** https://YOUR-USERNAME.github.io/job-market-analytics-pipeline/

[![Dashboard](assets/cover.png)](https://YOUR-USERNAME.github.io/job-market-analytics-pipeline/)

## Key findings (12 Nov – 21 Dec 2026)

- **261 unique postings** from **184 companies** analysed.
- Of the 95 postings that name specific tools, **SQL (46%), Power BI (44%) and Python (40%)** lead, almost tied. Excel comes a distant fourth (20%).
- **The more senior the role, the more SQL and Python.** SQL appears in 29% of internships, 49% of junior roles and 75% of mid/senior roles; Python goes from 29% to 40% and 62%. Internships lean on Power BI and Excel instead. (Small samples: n = 34, 45 and 16.)
- **77% of postings that ask for SQL also ask for Python**, and 89% of those asking for Python also ask for SQL: they come as a pair.
- Most postings that don't fit a junior profile ask for more experience (senior or 3+ years) or are not really analytical roles.

![Skills in demand](assets/skills.png)

![Tool demand by seniority](assets/seniority.png)

The dashboard also includes the pipeline funnel, weekly volumes, the scoring rubric and a filterable explorer of every anonymised posting:

![Posting explorer](assets/explorer.gif)

![Pipeline funnel and weekly volume](assets/funnel.png)

## How it works

```mermaid
flowchart LR
    A[Gmail job alerts] --> C[Ingestion]
    B[Serper.dev web search] --> C
    C -->|normalise URL + job key| D{Already seen?}
    D -->|yes| X[Skip]
    D -->|no| E[Queue sheet]
    E --> F[Fetch full posting text<br/>JSON-LD / HTML / fallback search]
    F --> G[Gemini API<br/>structured extraction]
    G --> H{Same company + role<br/>already stored?}
    H -->|yes| X
    H -->|no| I[Rule-based scoring]
    I --> J[(Google Sheets<br/>Pipeline · Discards · Health)]
    J --> K[Daily summary email]
    J --> L[Anonymised dashboard]
```

1. **Ingestion** (`Ingesta.gs`): reads unread job alert emails from a Gmail label and runs a set of Google searches through the Serper.dev API. Each URL is normalised (tracking parameters removed) and turned into a stable *job key*, so the same posting is never processed twice.
2. **Pre-filters** (`Filtros.gs`): cheap regex filters on title and location discard senior roles and postings outside the Barcelona area before any API call is spent on them.
3. **Text retrieval** (`Procesamiento.gs`): fetches the full posting, reading the `JobPosting` JSON-LD when the page has it and falling back to cleaned HTML or a search for the same posting on another site.
4. **Structured extraction** (`Gemini.gs`): Gemini receives the text and must return JSON that follows a fixed schema: role type, seniority, minimum years, tools, sector, work modality, internship agreement, salary, languages and a two-sentence summary. It extracts; it does not score.
5. **Second deduplication**: postings published on several sites are matched by company + role.
6. **Scoring** (`Scoring.gs`): a deterministic rubric out of 100 (tools 30, role type 30, level 20, location and modality 20, plus bonuses and penalties) with hard knock-outs (senior role, more than 3 years required, non-analytical role, blocking language, outside the area). Weights live in a `Config` sheet, so they can be tuned without touching code, and the same posting always gets the same score.
7. **Monitoring** (`Reporting.gs`): every run writes a health row (volumes per source, duplicates, errors, duration) and sends a daily summary email with warnings, for example when a source has returned nothing for several days.

### Design decisions

- **The LLM extracts, the code decides.** Scoring with fixed rules instead of asking the model for a score makes results reproducible and explainable.
- **Two layers of deduplication**: by URL key before any processing, and by company + role after extraction.
- **Built for Apps Script limits**: a runtime brake stops the batch before Google's 6-minute limit, saves progress and schedules a continuation run with a time-based trigger. A script lock prevents overlapping runs.
- **Secrets stay out of the code**: API keys are read from Script Properties.

## Repository structure

```
src/        Apps Script source files (.gs)
docs/       Anonymised dashboard (static HTML + data_en.json), served with GitHub Pages
assets/     Screenshots for this README
```

| File | Purpose |
| --- | --- |
| `Main.gs` | Entry points, run orchestration, continuation triggers |
| `Config.gs` | Sheet IDs, tab names, search queries and default weights |
| `Ingesta.gs` | Gmail and Serper ingestion, URL normalisation |
| `Filtros.gs` | Title and location pre-filters |
| `Procesamiento.gs` | Queue processing, text retrieval, deduplication |
| `Gemini.gs` | Gemini API call and extraction schema |
| `Scoring.gs` | Scoring rubric and knock-outs |
| `Reporting.gs` | Health log and daily summary email |
| `Utils.gs` | URL helpers, job keys, sheet read/write helpers |
| `Mantenimiento.gs` | Trigger setup and test utilities |

## Running it yourself

1. Create a Google Sheet with the tabs `Ofertas_Pipeline`, `Cola`, `Descartes`, `Salud` and `Config`, and an Apps Script project bound to it (or a standalone one).
2. Copy the files in `src/` into the project and set `SPREADSHEET_ID` and `USER_EMAIL` in `Config.gs`.
3. In **Project Settings → Script Properties**, add `GEMINI_API_KEY` and, optionally, `SERPER_API_KEY`.
4. Create a Gmail label (`Ofertas_Data` by default) and send your job alerts to it with a filter.
5. Run `setupTriggers()` once to schedule the daily run.

## Tools

Google Apps Script (JavaScript) · Google Sheets · Gmail · Gemini API · Serper.dev API · Python (anonymisation and aggregation for the dashboard) · HTML/CSS/SVG

## Author

Marc Acebedo · Master's student in Data Analytics for Business at UPF Barcelona School of Management · [LinkedIn](https://www.linkedin.com/in/marc-acebedo)
