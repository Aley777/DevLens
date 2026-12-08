# DevLens — Codebase Intelligence Platform

**Understand your codebase. Visualize dependencies. Detect technical debt. Assess pull request risk.**

DevLens analyzes GitHub repositories and turns their source code into actionable insights about architecture, dependencies, complexity, technical debt, and pull request risk. It combines static analysis, graph algorithms, PostgreSQL full-text retrieval, and AI-powered codebase Q&A.

**Live Demo:** https://devlens-4zv5.onrender.com

## Features

| Feature | Description |
|---|---|
| Repository analysis | Downloads a GitHub repository archive and processes it asynchronously through a PostgreSQL-backed job queue. |
| Project structure | Explores the folder tree with Lines of Code (LOC) and complexity indicators, plus an interactive treemap. |
| Dependency visualization | Builds file- and folder-level force-directed dependency graphs with D3.js. Supports TypeScript path aliases and monorepo workspace resolution. |
| Circular dependency detection | Uses an iterative Tarjan Strongly Connected Components (SCC) algorithm and reports a shortest example cycle for each component. Type-only imports are excluded. |
| Complexity analysis | Uses Babel AST for JavaScript and TypeScript function-level cyclomatic complexity, nesting depth, function length, and parameter counts. |
| Technical debt | Detects rule-based code quality issues, estimates remediation effort, and assigns an A–E grade. |
| AI codebase Q&A | Retrieves relevant code with PostgreSQL full-text search (RAG), enriches context with dependency relationships, and generates answers with Claude and source references. |
| Pull request risk | Scores pull requests from 0–100 using change size, complexity, dependency blast radius, cycles, missing tests, sensitive paths, and deleted files. |
| User accounts | Supports registration and sign-in with email and password. Each account can access only its own repositories and analyses. |

## Tech Stack

- **Backend:** Node.js, Express.js, REST API
- **Database:** PostgreSQL, Neon, SQL
- **Code analysis:** Babel Parser, AST, Tarjan SCC, dependency graph algorithms
- **AI and retrieval:** Anthropic Claude API, RAG, PostgreSQL Full-Text Search
- **Frontend and visualization:** Vanilla JavaScript, HTML, CSS, D3.js
- **Integrations:** GitHub REST API
- **Security:** Node.js scrypt password hashing, HTTP-only session cookies, Helmet, rate limiting
- **Deployment:** Render, Neon PostgreSQL

## Language Support

| Language | Analysis approach |
|---|---|
| JavaScript | Babel AST |
| TypeScript | Babel AST |
| Python | Regex-based parsing |
| Go | Regex-based parsing |
| Java | Regex-based parsing |

JavaScript and TypeScript receive AST-based complexity analysis. Python, Go, and Java receive regex-based import analysis and approximate complexity metrics.

## Authentication and Data Isolation

- Users can create an account with a name, email address, and password.
- Passwords are hashed with Node.js `scrypt`; plaintext passwords are never stored.
- Sessions use random tokens stored as SHA-256 hashes in PostgreSQL.
- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- Sessions expire after 30 days.
- Repository records are associated with the account that created them. Analysis endpoints enforce ownership checks.
- Registration and login endpoints are rate-limited.

**Current authentication limitations:** Email ownership is not verified, and password reset / email recovery is not implemented yet. Add these before using the application for a production service with sensitive user data.

## Architecture

```text
DevLens/
├── public/
│   ├── index.html       # Main application
│   ├── login.html       # Sign-in and registration screen
│   ├── auth.js          # Authentication UI
│   ├── app.js           # Main single-page application
│   └── styles.css
├── src/
│   ├── server.js        # Express server, security middleware, routing
│   ├── auth.js          # Password hashing and session management
│   ├── config.js
│   ├── db.js
│   ├── schema.sql
│   ├── migrate.js
│   ├── github.js
│   ├── routes/
│   │   ├── api.js       # Analysis API
│   │   └── auth.js      # Registration, login, logout, current user
│   ├── jobs/            # PostgreSQL-backed job queue and worker
│   ├── analysis/        # Parsing, resolution, graph, debt, pipeline
│   ├── ai/              # Claude integration and RAG question answering
│   └── pr/              # Pull request risk scoring
├── scripts/
├── test/
├── render.yaml
└── package.json
```

### Repository Analysis Pipeline

```text
GitHub Repository
       ↓
POST /api/analyses
       ↓
PostgreSQL Job Queue
       ↓
Background Worker
       ↓
Archive Download
       ↓
AST Parsing & Import Extraction
       ↓
Dependency Resolution & Graph Construction
       ↓
Cycle, Complexity & Technical Debt Analysis
       ↓
Code Chunking & Full-Text Indexing
       ↓
PostgreSQL Transaction
       ↓
Analysis Results
```

The queue uses PostgreSQL `FOR UPDATE SKIP LOCKED` for safe job claiming, with retry handling and stale-job recovery. The latest three analyses per repository are retained by default.

## API Reference

All analysis endpoints require an authenticated session. Authentication endpoints are public.

### Authentication

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/register` | Create an account (`{ name, email, password }`). |
| POST | `/api/auth/login` | Sign in (`{ email, password }`). |
| POST | `/api/auth/logout` | End the current session. |
| GET | `/api/auth/me` | Return the current account. |

### Analysis

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/analyses` | Start an analysis (`{ url, branch? }`). |
| GET | `/api/analyses` | List the signed-in user's analyses. |
| GET | `/api/analyses/:id` | Retrieve analysis details. |
| DELETE | `/api/analyses/:id` | Delete an analysis. |
| GET | `/api/analyses/:id/tree` | Retrieve the project structure. |
| GET | `/api/analyses/:id/graph?level=file` | Retrieve the file-level dependency graph. |
| GET | `/api/analyses/:id/graph?level=folder` | Retrieve the folder-level dependency graph. |
| GET | `/api/analyses/:id/cycles` | Retrieve circular dependencies. |
| GET | `/api/analyses/:id/complexity` | Retrieve complexity metrics. |
| GET | `/api/analyses/:id/debt` | Retrieve technical debt findings. |
| POST | `/api/analyses/:id/ask` | Ask a codebase question (`{ question }`). |
| POST | `/api/analyses/:id/pr-risk` | Analyze a pull request (`{ pr }`, number or URL). |
| GET | `/healthz` | Health check, including database connectivity. |

## Deployment

DevLens is deployed with **Render** and **Neon PostgreSQL**.

- **Render** hosts the Node.js application, frontend, REST API, and background worker.
- **Neon** provides managed PostgreSQL hosting.
- **GitHub** provides repository metadata and source archives.
- **Anthropic** powers AI-based codebase answers and pull request summaries.

### Deploy Your Own Instance

1. Fork or clone this repository.
2. Create a PostgreSQL project on [Neon](https://neon.tech/).
3. Copy the **Direct Connection** string from Neon. Use the direct connection rather than the pooled URL for migration compatibility.
4. Create a Render Blueprint from the repository using **New → Blueprint**.
5. Configure the environment variables below in Render.
6. Apply the Blueprint and wait for the service to deploy.
7. Open the service URL and create your account from the registration screen.

The database schema is applied automatically during startup. Migrations are designed to be idempotent. The first account created after upgrading can adopt pre-existing unassigned repository records from the earlier single-user version.

### Environment Variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | Neon PostgreSQL Direct Connection string. |
| `DATABASE_SSL` | Yes on Neon | Set to `true` for SSL connections. |
| `GITHUB_TOKEN` | Recommended | GitHub Personal Access Token for higher API rate limits and private repository access. |
| `ANTHROPIC_API_KEY` | Optional | Enables AI-generated codebase answers and PR summaries. |
| `ANTHROPIC_MODEL` | Optional | Anthropic model identifier. |
| `NODE_ENV` | Production | Set to `production` to enable secure session cookies. |
| `RUN_WEB` | Yes for web service | Enables the web server. |
| `RUN_WORKER` | Yes for combined service | Enables background job processing. |
| `WORKER_CONCURRENCY` | Optional | Number of concurrent worker jobs; defaults to `1`. |
| `PORT` | Managed by Render | HTTP port. |

Never commit `.env` files, database credentials, or API tokens to GitHub. Use Render's Environment settings for secrets.

### Deployment Notes

- Render Free web services can spin down after inactivity. Background jobs pause while the service is asleep; a paid instance is recommended for continuous processing.
- The worker runs in the web service process by default. For larger workloads, deploy a separate worker service and set `RUN_WORKER=false` on the web service.
- Neon storage, compute, and usage limits depend on the selected plan.

## Run Locally

### Requirements

- Node.js 20+
- PostgreSQL 13+
- npm

### Installation

```bash
git clone https://github.com/Aley777/DevLens.git
cd DevLens
npm install
cp .env.example .env
```

Set `DATABASE_URL` and any optional API keys in `.env`, then run:

```bash
npm start
```

Open `http://localhost:3000` and create an account.

### Tests

```bash
npm test
```

The repository also includes an end-to-end test script that can be run against a fixture archive:

```bash
DATABASE_URL=postgres://... node scripts/e2e.mjs fixture.tgz
```

## Current Limitations and Roadmap

- Semantic vector search is not implemented; retrieval currently uses PostgreSQL full-text search with camelCase and snake_case expansion.
- Python, Go, and Java do not yet have AST-based parsing.
- Email verification and password reset are not implemented.
- Git history metrics such as code churn and hotspot detection are not included yet.
- Automatic GitHub webhook comments for pull request risk are planned future work.
- Python standard-library imports may occasionally appear in the external dependency list.

Potential future improvements include pgvector embeddings, GitHub OAuth, richer language parsers, repository history analytics, and automated pull request feedback.

## License

This project is developed as a software engineering portfolio project.
