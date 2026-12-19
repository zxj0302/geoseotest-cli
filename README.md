# geoseotest-cli

[![zxj0302/geoseotest-cli MCP server](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli/badges/score.svg)](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli)

Zero-dependency CLI, GitHub Action, stdio MCP server, and Agent Skill for **[GeoSeoTest](https://geoseotest.com/en)** — deterministic **GEO (Generative Engine Optimization)** and **Technical SEO** diagnostics powered by live HTTP traces, 22-bot RFC 9309 evaluation, 5 live WAF probes, `/llms.txt` validation, JSON-LD entity inspection, and passage citability scoring.

**No sign-up, no external paid API keys, and zero runtime dependencies** (Node.js 20+ native `fetch`).

---

## Features

- **4-Pillar GEO & SEO Audit (`audit`)**: Scores Technical SEO (`25%`), AI Crawler Access (`20%`), Structured Data (`20%`), and Content & Passage Citability (`35%`), with CI thresholds (`--min-score`, `--fail-on-error`) and shareable report + SVG badge links (`--save`).
- **AI Bot & Live WAF Checker (`bots`)**: Parses `robots.txt` for 22 AI & search crawlers and fires 5 live HTTP probes (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`, `GPTBot`, `Googlebot`) to detect silent Cloudflare/CDN HTTP `403` or `429` blocks.
- **`/llms.txt` Validator (`llms`)**: Checks `llmstxt.org` structure, link count, token budget, and `/llms-full.txt` pairing.
- **Page Comparison (`compare`)**: Compares two URLs side by side across all 4 dimensions and crawler policies.
- **GitHub Action (`action.yml`)**: Drops into release or PR workflows, posts Markdown reports to `$GITHUB_STEP_SUMMARY`, and exports scores/badges as step outputs.
- **Stdio MCP Server (`geoseotest-mcp`)**: Exposes `geoseotest_audit`, `geoseotest_check_ai_bots`, `geoseotest_validate_llms_txt`, and `geoseotest_compare` to Claude Code, Claude Desktop, Cursor, and Antigravity.

---

## 1. CLI Usage

Run directly without pre-installing via [npm (`geoseotest-cli`)](https://www.npmjs.com/package/geoseotest-cli):

```bash
# Quick audit (passing a URL/domain directly runs `audit`)
npx geoseotest-cli https://example.com

# Single-URL GEO & SEO audit with CI score/WAF gates + shareable report link
npx geoseotest-cli audit https://example.com --min-score 80 --fail-on-waf-block --save

# Check 22 AI bots in robots.txt + 5 live WAF HTTP probes
npx geoseotest-cli bots https://example.com --fail-on-waf-block

# Validate /llms.txt
npx geoseotest-cli llms https://example.com --strict

# Compare your page against a competitor
npx geoseotest-cli compare https://example.com https://llmstxt.org
```

Or install globally (you can also run directly from GitHub via `npx github:zxj0302/geoseotest-cli ...`):

```bash
npm install -g geoseotest-cli
geoseotest https://example.com
```

Useful flags:
- `--min-score <0-100>` — exit `1` if score is below threshold (`audit`, `bots`, `llms`)
- `--fail-on-error` — exit `1` if any diagnostic check fails (`audit`)
- `--fail-on-waf-block` — exit `1` if live WAF blocks AI search bots (`audit`, `bots`)
- `--strict` — exit `1` if `/llms.txt` is missing or non-compliant (`llms`)
- `--save` — save shareable web report & SVG badge link (`audit`, `compare`)
- `--no-fresh` — allow cached results within the 120s TTL (`audit`)
- `--json` / `--markdown` — print raw JSON or GitHub-Flavored Markdown tables
- `--origin <url>` — point to a custom/self-hosted GeoSeoTest instance (or set `GEOSEOTEST_ORIGIN`; also supported by standalone `geoseotest-mcp [--origin <url>]`)

Exit codes: `0` pass, `1` threshold/gate failed, `2` invalid input or network/API error.

---

## 2. GitHub Action

Add a post-deploy or scheduled GEO & WAF check in `.github/workflows/geo-audit.yml`:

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

Outputs available via `${{ steps.geo.outputs.* }}`: `overall-score`, `technical-seo`, `ai-crawler-access`, `structured-data`, `content-citability`, `failing-checks`, `waf-mismatches` (total mismatches across all 5 probed bots), `ai-search-waf-blocks` (AI search bot blocks gated by `fail-on-waf-block`), `report-url`, `badge-url`.

---

## 3. MCP Server (Claude Code / Cursor / Claude Desktop / Antigravity)

Add to your MCP client configuration:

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

*(You can also point `args` to `["-y", "github:zxj0302/geoseotest-cli", "mcp"]`.)*

Or install as an Agent Skill:

```bash
npx skills add zxj0302/geoseotest-cli
```

### Glama MCP Directory

This MCP server is listed on **[Glama](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli)**, where you can:

- browse the server's 4 tools (`geoseotest_audit`, `geoseotest_check_ai_bots`, `geoseotest_validate_llms_txt`, `geoseotest_compare`) and check its quality score
- inspect the server configuration and test it online using **[MCP Inspector](https://glama.ai/mcp/inspector)** before installing locally

[![zxj0302/geoseotest-cli MCP server](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli/badges/score.svg)](https://glama.ai/mcp/servers/zxj0302/geoseotest-cli)

---

## Rate Limits & Privacy

- Public endpoint (`https://geoseotest.com`) allows **10 `POST` requests per minute per IP**.
- Saved reports (`--save` / `save-report: true`) are strictly link-only (`noindex`), never listed publicly, and include a live SVG score badge endpoint (`/api/badge/:id.svg`).
- Full web workbench, 15 standalone tools, 12 copy-paste config templates, and OpenAPI 3.1 docs: **[geoseotest.com/en/api-docs](https://geoseotest.com/en/api-docs)**.
- Live AI Bot & WAF Checker: **[geoseotest.com/en/tools/ai-bot-checker](https://geoseotest.com/en/tools/ai-bot-checker)**.
- Side-by-Side SEO / GEO Page Compare: **[geoseotest.com/en/compare](https://geoseotest.com/en/compare)**.
- Empirical benchmark data: **[2026 30-Site AI Crawler & `/llms.txt` Benchmark](https://geoseotest.com/en/guides/ai-crawler-llms-txt-benchmark-2026)**.

## License

MIT
