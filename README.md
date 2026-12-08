# DevLens — Codebase Intelligence Platform

**Understand your codebase. Visualize dependencies. Detect technical debt. Analyze pull requests.**

DevLens is a codebase intelligence platform that analyzes GitHub repositories and provides actionable insights into project architecture, dependencies, code complexity, technical debt, and pull request risks.

It combines static code analysis, dependency graph traversal, PostgreSQL full-text search, and AI-powered question answering to help developers understand and maintain complex codebases.

**Live Demo:** https://devlens-4zv5.onrender.com

---

## Features

| Feature | Description |
|---|---|
| **Repository Analysis** | Downloads GitHub repository archives and processes them asynchronously through a background job queue. |
| **Project Structure Visualization** | Displays an interactive folder tree with Lines of Code (LOC) and complexity indicators, alongside a treemap visualization. |
| **Dependency Graph** | Generates interactive force-directed dependency graphs at file and folder levels using D3.js. Supports TypeScript aliases and monorepo workspace resolution. |
| **Circular Dependency Detection** | Detects circular dependencies using an iterative Tarjan Strongly Connected Components (SCC) algorithm and identifies the shortest example cycle for each component. Type-only imports are excluded. |
| **Code Complexity Analysis** | Analyzes cyclomatic complexity, nesting depth, function length, and parameter count using Babel AST for JavaScript and TypeScript. |
| **Technical Debt Analysis** | Identifies rule-based code quality issues, estimates remediation time, and assigns an overall technical debt grade from A to E. |
| **AI-Powered Codebase Q&A** | Uses PostgreSQL full-text search (RAG) and dependency graph context to retrieve relevant code snippets and generate answers with Claude. Includes source file and line references. |
| **Pull Request Risk Analysis** | Evaluates pull requests based on code size, scope, complexity, blast radius, circular dependencies, missing tests, sensitive paths, and deleted files. Produces a risk score from 0 to 100. |

## Language Support

| Language | Analysis Method |
|---|---|
| JavaScript | Babel AST |
| TypeScript | Babel AST |
| Python | Regex-based analysis |
| Go | Regex-based analysis |
| Java | Regex-based analysis |

JavaScript and TypeScript receive full AST-based analysis. Python, Go, and Java use regex-based parsing, providing import graph information with approximate complexity metrics.

---

## Tech Stack

| Category | Technologies |
|---|---|
| Backend | Node.js, Express.js |
| Database | PostgreSQL, Neon |
| Code Parsing | Babel Parser |
| Code Analysis | AST, Tarjan SCC, Dependency Graph |
| Visualization | D3.js |
| AI Integration | Anthropic Claude API |
| Search & Retrieval | PostgreSQL Full-Text Search, RAG |
| Background Processing | PostgreSQL Job Queue |
| GitHub Integration | GitHub REST API |
| Security | Helmet, HTTP Basic Authentication, Rate Limiting |
| Deployment | Render, Neon PostgreSQL |

---

## Architecture

```text
DevLens/
│
├── public/
│   ├── index.html
│   ├── app.js
│   └── styles.css
│
├── src/
│   ├── server.js
│   ├── config.js
│   ├── db.js
│   ├── schema.sql
│   ├── migrate.js
│   ├── github.js
│   │
│   ├── routes/
│   │   └── api.js
│   │
│   ├── jobs/
│   │   ├── queue.js
│   │   └── worker.js
│   │
│   ├── analysis/
│   │   ├── pipeline.js
│   │   ├── parser.js
│   │   ├── resolver.js
│   │   ├── graph.js
│   │   ├── debt.js
│   │   ├── chunker.js
│   │   └── lang.js
│   │
│   ├── ai/
│   │   ├── llm.js
│   │   └── qa.js
│   │
│   └── pr/
│       └── risk.js
│
├── scripts/
├── test/
├── render.yaml
├── package.json
└── README.md
```

### Analysis Pipeline

Repository analysis follows an asynchronous processing pipeline:

```text
GitHub Repository
       |
       v
POST /api/analyses
       |
       v
PostgreSQL Job Queue
       |
       v
Background Worker
       |
       v
Repository Archive Download
       |
       v
AST Parsing & Import Extraction
       |
       v
Dependency Resolution
       |
       v
Dependency Graph & Cycle Detection
       |
       v
Complexity & Technical Debt Analysis
       |
       v
Code Chunking & Search Indexing
       |
       v
PostgreSQL Transaction
       |
       v
Analysis Results
```

The job queue uses PostgreSQL `FOR UPDATE SKIP LOCKED` for concurrent-safe job processing, with retry handling and stale job recovery.

Analysis results are stored in PostgreSQL. The system retains the latest three analyses per repository by default.

---

## AI-Powered Codebase Q&A

DevLens combines Retrieval-Augmented Generation (RAG) with dependency graph context to answer questions about analyzed repositories.

The retrieval process:

1. Splits source code into searchable chunks.
2. Indexes code using PostgreSQL full-text search.
3. Expands search context using dependency relationships.
4. Retrieves relevant code snippets.
5. Sends the retrieved context to Anthropic Claude.
6. Returns an answer with source file and line references.

Without an Anthropic API key, the application can still return relevant code search results, but AI-generated answers are disabled.

## Pull Request Risk Analysis

DevLens calculates a risk score between 0 and 100 using multiple factors:

- Changed file count and overall change size
- Scope of modifications
- Code complexity
- Blast radius through indirect dependencies
- Circular dependency impact
- Missing test coverage
- Changes to sensitive paths
- Deleted files

The result helps developers identify potentially risky changes before merging a pull request.

---

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/analyses` | Start a repository analysis (`{ url, branch? }`). |
| GET | `/api/analyses` | List analyses. |
| GET | `/api/analyses/:id` | Retrieve analysis details. |
| GET | `/api/analyses/:id/tree` | Retrieve project structure. |
| GET | `/api/analyses/:id/graph?level=file` | Retrieve file-level dependency graph. |
| GET | `/api/analyses/:id/graph?level=folder` | Retrieve folder-level dependency graph. |
| GET | `/api/analyses/:id/cycles` | Retrieve circular dependencies. |
| GET | `/api/analyses/:id/complexity` | Retrieve complexity metrics. |
| GET | `/api/analyses/:id/debt` | Retrieve technical debt findings. |
| POST | `/api/analyses/:id/ask` | Ask a question about the codebase (`{ question }`). |
| POST | `/api/analyses/:id/pr-risk` | Analyze pull request risk (`{ pr }`). |

The `pr` parameter accepts a pull request number or URL.

**Health Check:** `GET /healthz`

---

## Deployment

DevLens is deployed using **Render** and **Neon PostgreSQL**.

- **Render:** Hosts the Node.js application, web interface, API, and background worker.
- **Neon:** Provides managed PostgreSQL database hosting.
- **GitHub:** Stores the source code and provides repository access.
- **Anthropic:** Powers AI-based codebase question answering and PR summaries.

### Live Application

https://devlens-4zv5.onrender.com

### Deploy Your Own Instance

1. Fork or clone this repository to your GitHub account.
2. Create a PostgreSQL project on [Neon](https://neon.tech/).
3. Copy your Neon **Direct Connection String**.
4. Open [Render Dashboard](https://dashboard.render.com/).
5. Select **New → Blueprint** and connect your GitHub repository.
6. Configure the required environment variables in Render.
7. Apply the Blueprint and wait for deployment to complete.

The application automatically applies the database schema during startup. The migration is idempotent.

### Environment Variables

Configure the following variables in Render's Environment settings:

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | Neon PostgreSQL connection string (Direct Connection). |
| `DATABASE_SSL` | Yes | Set to `true` for Neon connections. |
| `APP_USER` | Recommended | HTTP Basic Auth username. Defaults to `devlens`. |
| `APP_PASSWORD` | Yes for public deployment | Application access password. |
| `GITHUB_TOKEN` | Recommended | GitHub Personal Access Token for higher API rate limits and private repository access. |
| `ANTHROPIC_API_KEY` | Optional | Enables AI-powered answers and PR summaries. |
| `ANTHROPIC_MODEL` | Optional | Anthropic model identifier. Defaults to `claude-sonnet-5-5`. |
| `PORT` | Automatic | Application port. |
| `RUN_WEB` | Automatic | Enables the web server. |
| `RUN_WORKER` | Automatic | Enables the background worker. |
| `WORKER_CONCURRENCY` | Optional | Number of concurrent worker jobs. Defaults to `1`. |

**Security:** Always configure `APP_PASSWORD` before exposing an instance publicly. Without it, the application does not require authentication, and anyone can potentially use its connected GitHub and Anthropic resources.

For private repository analysis, the GitHub token must have access to the target repositories and the required read permissions.

Never commit API keys, database credentials, or access tokens to GitHub.

---

## Running Locally

### Prerequisites

- Node.js 20+
- PostgreSQL 13+
- npm

### Installation

Clone the repository:

```bash
git clone https://github.com/Aley777/DevLens.git
cd DevLens
```

Install dependencies:

```bash
npm install
```

Create your environment file:

```bash
cp .env.example .env
```

Configure the database connection and optional API keys in `.env`.

Run the application:

```bash
npm start
```

The application will be available at:

```text
http://localhost:3000
```

### Run Tests

```bash
npm test
```

### End-to-End Test

The project also includes an end-to-end test script that can be executed against a fixture archive:

```bash
DATABASE_URL=postgres://... node scripts/e2e.mjs fixture.tgz
```

---

## Configuration & Limitations

Default analysis limits:

| Setting | Default |
|---|---:|
| Maximum file size | 300 KB |
| Maximum files per repository | 5,000 |
| Maximum archive size | 120 MB |
| Stored analyses per repository | 3 |

These limits can be adjusted using environment variables.

### Current Limitations

- JavaScript and TypeScript receive AST-based analysis, while Python, Go, and Java use regex-based analysis.
- Semantic vector search is not implemented yet. Retrieval currently uses PostgreSQL full-text search with camelCase and snake_case expansion.
- User management and individual accounts are not implemented. Application access is protected through shared HTTP Basic Authentication.
- Python standard library imports may sometimes appear in the external dependency list.
- Git history metrics such as code churn and hotspot detection are not currently included.
- Automatic GitHub webhook integration for pull request risk comments is not implemented yet.

### Deployment Notes

- Render Free web services can spin down after 15 minutes of inactivity. Background processing also pauses while the service is asleep.
- For more consistent background processing, consider a paid Render plan.
- The worker currently runs inside the web service process by default. A separate worker service can be introduced as workload increases.
- Neon database availability, storage, and usage limits depend on the selected Neon plan.

---

## Roadmap

Potential future improvements:

- [ ] Semantic code search using pgvector and embeddings
- [ ] GitHub OAuth integration and per-user repository access
- [ ] Git history analysis, code churn, and hotspot detection
- [ ] Automated GitHub webhook integration
- [ ] Automatic pull request risk comments
- [ ] Dedicated background worker service
- [ ] Expanded language support and AST-based analysis
- [ ] More advanced code quality and architecture metrics

---

## License

This project is developed as a software engineering portfolio project.

