---
name: geoseotest
description: Run deterministic GEO (Generative Engine Optimization) and Technical SEO audits, live AI bot WAF 403 probes, /llms.txt validation, and page comparisons via GeoSeoTest.
---

# GeoSeoTest Skill

Use this skill whenever the user wants to audit a live URL for AI search readiness (GEO), technical SEO, `robots.txt` rules for 22 AI crawlers, live Cloudflare/CDN WAF blocks on `OAI-SearchBot`/`PerplexityBot`/`Claude-SearchBot`/`GPTBot`, `/llms.txt` compliance, or side-by-side page comparisons.

## Quick CLI Commands (Zero Install / Zero API Key)

Run directly with Node 20+:

```bash
# Quick 4-pillar GEO & Technical SEO audit (passing a URL/domain directly runs `audit`)
npx --yes github:zxj0302/geoseotest-cli https://example.com --min-score 80 --fail-on-waf-block --save

# Check 22 AI bots in robots.txt + 5 live WAF HTTP probes (catches silent 403/429 blocks)
npx --yes github:zxj0302/geoseotest-cli bots https://example.com --fail-on-waf-block

# Validate /llms.txt and /llms-full.txt structure and token budget
npx --yes github:zxj0302/geoseotest-cli llms https://example.com --strict

# Compare two URLs across all 4 GEO/SEO dimensions
npx --yes github:zxj0302/geoseotest-cli compare https://example.com https://competitor.com
```

Add `--json` for structured output or `--markdown` for report-ready tables.

## MCP Server Mode

If configured as an MCP server (`npx -y github:zxj0302/geoseotest-cli mcp`), invoke:
- `geoseotest_audit`: full single-URL audit (`url`, optional `fresh`, `save`)
- `geoseotest_check_ai_bots`: RFC 9309 + 5 live WAF HTTP probes (`url`)
- `geoseotest_validate_llms_txt`: `/llms.txt` validator (`url`)
- `geoseotest_compare`: side-by-side comparison (`urlA`, `urlB`, optional `save`)

## Notes
- Public API rate limit: 10 POST requests/minute per IP on `https://geoseotest.com`.
- Web workbench, 15 standalone tools, and 12 copy-paste config templates: https://geoseotest.com/en
