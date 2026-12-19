<div align="center">

<a href="https://geoseotest.com/en">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/zxj0302/geoseotest-cli/main/assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/zxj0302/geoseotest-cli/main/assets/logo-light.svg" />
    <img src="https://raw.githubusercontent.com/zxj0302/geoseotest-cli/main/assets/logo-light.svg" alt="GeoSeoTest Logo" width="76" height="76" />
  </picture>
</a>

# geoseotest-cli

**Deterministic GEO (Generative Engine Optimization) & Technical SEO diagnostics for your terminal, AI coding agents, and CI pipelines.**

[![npm version](https://img.shields.io/npm/v/geoseotest-cli?style=flat-square&logo=npm&logoColor=white&color=CB3837)](https://www.npmjs.com/package/geoseotest-cli)
[![CI](https://img.shields.io/github/actions/workflow/status/zxj0302/geoseotest-cli/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/zxj0302/geoseotest-cli/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/node/v/geoseotest-cli?style=flat-square&logo=nodedotjs&logoColor=white&color=339933)](https://nodejs.org)
[![Official MCP Registry](https://img.shields.io/badge/MCP-Official%20Registry-181715?style=flat-square&logo=modelcontextprotocol&logoColor=white)](https://registry.modelcontextprotocol.io/v0.1/servers?search=geoseotest)
[![License: MIT](https://img.shields.io/badge/license-MIT-C85A32?style=flat-square)](./LICENSE)
[![zxj0302/geoseotest-cli MCP server](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli/badges/score.svg)](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli)

[Web Workbench](https://geoseotest.com/en) · [Sample PDF Report](https://geoseotest.com/en/reports) · [OpenAPI 3.1 Docs](https://geoseotest.com/en/api-docs) · [30-Site Benchmark](https://geoseotest.com/en/guides/ai-crawler-llms-txt-benchmark-2026) · [Glama Listing](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli)

<br />

<a href="https://geoseotest.com/en">
  <img src="https://raw.githubusercontent.com/zxj0302/geoseotest-cli/main/assets/banner.png" alt="geoseotest-cli — GEO & Technical SEO CLI, MCP Server & GitHub Action" width="100%" />
</a>

</div>

Zero-dependency CLI, GitHub Action, stdio MCP server (`io.github.zxj0302/geoseotest-cli`), and Agent Skill for **[GeoSeoTest](https://geoseotest.com/en)** — powered by live HTTP traces, 22-bot RFC 9309 `robots.txt` evaluation, 5 live WAF HTTP probes, `/llms.txt` validation, JSON-LD entity inspection, and passage citability scoring.

**No sign-up, no external paid API keys, and zero runtime dependencies** (Node.js 20+ native `fetch`).

---

## 📊 Why GeoSeoTest?

In our [2026 30-Site AI Crawler & `/llms.txt` Benchmark](https://geoseotest.com/en/guides/ai-crawler-llms-txt-benchmark-2026) (`29` reachable root domains), static `robots.txt` checks missed real edge issues:

- **17.2% (5/29)** of audited sites returned HTTP `403` or `429` on live bot probes even though their `robots.txt` allowed those bots.
- **51.7% (15/29)** served a spec-compliant `/llms.txt` file.
- **48.3% (14/29)** had no JSON-LD structured data on their homepage.

`geoseotest-cli` turns those checks into a single terminal command, CI quality gate, or MCP tool call.

---

## ⚡ Quick Start

Run directly with `npx` (no installation required):

```bash
npx geoseotest-cli https://geoseotest.com/en
```

Example output:

```text
GeoSeoTest Audit · https://geoseotest.com/en
HTTP 200 · 0 ms TTFB

  Overall:            97/100
  Technical SEO:      100/100
  AI Crawler Access:  100/100
  Structured Data:    90/100
  Content Citability: 96/100

Checks: 16 pass / 0 warn / 0 fail
```

Check `robots.txt` rules plus 5 live WAF HTTP probes:

```bash
npx geoseotest-cli bots https://geoseotest.com/en --fail-on-waf-block
```

```text
GeoSeoTest AI Bot & WAF Check · https://geoseotest.com/robots.txt
  robots.txt:    found (HTTP 200, score 100/100)
  AI Search:     9/9 allowed in robots.txt
  AI Training:   11/11 allowed in robots.txt
  Search Engine: 2/2 allowed in robots.txt

Live HTTP Probes (3/3 AI search allowed; WAF mismatches: 0)
  OAI-SearchBot      robots=allow    live=HTTP 200
  PerplexityBot      robots=allow    live=HTTP 200
  Claude-SearchBot   robots=allow    live=HTTP 200
  GPTBot             robots=allow    live=HTTP 200
  Googlebot          robots=allow    live=HTTP 200
```

---

## 💻 1. CLI Usage

### Commands

| Command | Description |
| :--- | :--- |
| `geoseotest <url>` / `geoseotest audit <url>` | Run a 16-check, 4-pillar GEO & Technical SEO audit (`Technical SEO 25%`, `AI Crawler Access 20%`, `Structured Data 20%`, `Content Citability 35%`). |
| `geoseotest bots <url>` | Evaluate 22 AI & search bots under RFC 9309 and fire 5 live HTTP probes (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`, `GPTBot`, `Googlebot`) to detect silent WAF `403`/`429` blocks. |
| `geoseotest llms <url>` | Validate `/llms.txt` and `/llms-full.txt` against `llmstxt.org` conventions (H1, blockquote summary, H2 sections, relative URLs, token budget). |
| `geoseotest compare <urlA> <urlB>` | Compare two URLs side by side across all 4 pillars and crawler policies. |
| `geoseotest mcp` | Start the stdio MCP server (also exposed as standalone `geoseotest-mcp`). |

### Examples

```bash
# Single-URL audit with score & WAF gates + shareable report link
npx geoseotest-cli audit https://example.com --min-score 80 --fail-on-waf-block --save

# Check 22 AI bots in robots.txt + 5 live WAF probes
npx geoseotest-cli bots https://example.com --fail-on-waf-block

# Enforce strict /llms.txt compliance
npx geoseotest-cli llms https://example.com --strict

# Side-by-side comparison against a competitor
npx geoseotest-cli compare https://example.com https://llmstxt.org
```

Install globally (or run directly from GitHub with `npx github:zxj0302/geoseotest-cli <url>`):

```bash
npm install -g geoseotest-cli
geoseotest https://example.com
```

### Flags & Exit Codes

| Flag | Commands | Behavior |
| :--- | :--- | :--- |
| `--min-score <0-100>` | `audit`, `bots`, `llms` | Exit `1` if score is below threshold. |
| `--fail-on-error` | `audit` | Exit `1` if any diagnostic check reports `fail`. |
| `--fail-on-waf-block` | `audit`, `bots` | Exit `1` if live HTTP probes detect WAF blocks on AI search bots. |
| `--strict` | `llms` | Exit `1` if `/llms.txt` is missing or non-compliant. |
| `--save` | `audit`, `compare` | Persist a link-only web report and live SVG badge URL. |
| `--no-fresh` | `audit` | Allow cached responses within the 120s TTL. |
| `--json` / `--markdown` | all | Output raw JSON or GitHub-Flavored Markdown tables. |
| `--origin <url>` | all, `mcp` | Override API origin (default `https://geoseotest.com`; also reads `GEOSEOTEST_ORIGIN`). |

Exit codes: `0` pass, `1` threshold/gate failed, `2` invalid input or network/API error.

---

## 🔌 2. MCP Server

Published on the **Official MCP Registry** as [`io.github.zxj0302/geoseotest-cli`](https://registry.modelcontextprotocol.io/v0.1/servers?search=geoseotest) and indexed on **[Glama](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli)**.

### Client Setup

**Claude Code:**

```bash
claude mcp add geoseotest -- npx -y geoseotest-cli mcp
```

**Cursor / Claude Desktop / Antigravity (`mcp.json` / `claude_desktop_config.json`):**

```json
{
  "mcpServers": {
    "geoseotest": {
      "command": "npx",
      "args": ["-y", "geoseotest-cli", "mcp"]
    }
  }
}
```

**VS Code (`.vscode/mcp.json`):**

```json
{
  "servers": {
    "geoseotest": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "geoseotest-cli", "mcp"]
    }
  }
}
```

*(You can also point `args` to `["-y", "github:zxj0302/geoseotest-cli", "mcp"]` or install as an Agent Skill via `npx skills add zxj0302/geoseotest-cli`.)*

### MCP Tools

| Tool | Required Args | Optional Args | Purpose |
| :--- | :--- | :--- | :--- |
| `geoseotest_audit` | `url` | `fresh` (bool, default `true`), `save` (bool) | Run a 16-check, 4-pillar GEO & Technical SEO audit with actionable Markdown output. |
| `geoseotest_check_ai_bots` | `url` | — | Parse `robots.txt` for 22 bots and run 5 live HTTP probes to surface silent WAF `403`/`429` blocks. |
| `geoseotest_validate_llms_txt` | `url` | — | Validate `/llms.txt` and `/llms-full.txt` structure, link hygiene, and token budget. |
| `geoseotest_compare` | `urlA`, `urlB` | `save` (bool) | Compare two pages side by side across scores, crawler rules, schema, and citability. |

### Glama MCP Directory

This MCP server is listed on **[Glama](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli)**, where you can:

- browse the server's 4 tools (`geoseotest_audit`, `geoseotest_check_ai_bots`, `geoseotest_validate_llms_txt`, `geoseotest_compare`) and check its quality score
- inspect the server configuration and test it online using **[MCP Inspector](https://glama.ai/mcp/inspector)** before installing locally

[![zxj0302/geoseotest-cli MCP server](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli/badges/score.svg)](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli)

---

## 🤖 3. GitHub Action

Add a post-deploy or scheduled GEO & WAF gate in `.github/workflows/geo-audit.yml`:

```yaml
name: GEO & AI Crawler Audit
on:
  workflow_dispatch:
  schedule:
    - cron: "0 9 * * 1"

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - name: Run GeoSeoTest Audit
        id: geo
        uses: zxj0302/geoseotest-cli@v1
        with:
          url: https://your-site.com
          command: audit
          min-score: "80"
          fail-on-error: "true"
          save-report: "true"

      - name: Verify AI bots are not blocked by WAF
        uses: zxj0302/geoseotest-cli@v1
        with:
          url: https://your-site.com
          command: bots
          fail-on-waf-block: "true"
```

### Action Inputs & Outputs

- **Inputs**: `url` (required), `command` (`audit` | `bots` | `llms`, default `audit`), `min-score` (`0`–`100`), `fail-on-error`, `fail-on-waf-block`, `save-report`, `fresh` (default `true`), `origin`.
- **Outputs (`${{ steps.geo.outputs.* }}`)**: `overall-score`, `technical-seo`, `ai-crawler-access`, `structured-data`, `content-citability`, `failing-checks`, `waf-mismatches` (total mismatches across all 5 probed bots), `ai-search-waf-blocks` (AI search bot blocks gated by `fail-on-waf-block`), `report-url`, `badge-url`.

---

## 🌐 Web Workbench & Free Tools

Every CLI & MCP check pairs with the full free bilingual web platform at **[geoseotest.com](https://geoseotest.com/en)**:

- **[Public Sample Report & PDF Export](https://geoseotest.com/en/reports)** — preview a complete GEO & SEO audit report and download sample PDF, Markdown, CSV, or JSON output.
- **[AI Bot & WAF Blocker Checker](https://geoseotest.com/en/tools/ai-bot-checker)** — live 22-bot + 5-probe WAF check with copyable Cloudflare WAF Skip rules.
- **[Schema Markup Checker & JSON-LD Generator](https://geoseotest.com/en/tools/schema)** — inspect `@graph` entities and generate valid JSON-LD (`Organization`, `Person`, `Article`, `FAQPage`, `HowTo`, `Product`, `Review`, `SoftwareApplication`, `BreadcrumbList`).
- **[Side-by-Side Page Comparison](https://geoseotest.com/en/compare)** — compare two URLs or raw HTML fixtures with prioritized action items.
- **[Free JSON API & OpenAPI 3.1 Docs](https://geoseotest.com/en/api-docs)** — zero-key REST API documentation and `curl` quickstarts.
- **[2026 30-Site AI Crawler & `/llms.txt` Benchmark](https://geoseotest.com/en/guides/ai-crawler-llms-txt-benchmark-2026)** — reproducible empirical study across 30 major websites.

---

## 🔒 Rate Limits & Privacy

- Public endpoint (`https://geoseotest.com`) allows **10 `POST` requests per minute per IP** (`GET` read endpoints are exempt).
- Saved reports (`--save` / `save-report: true`) use link-only 60-bit random IDs, return `Cache-Control: private, no-store` and `X-Robots-Tag: noindex, nofollow`, and are never listed publicly.

## 📄 License

MIT
