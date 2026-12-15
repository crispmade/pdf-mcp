# CrispMade PDF — Official MCP Server

Zero-dependency [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server for **[CrispMade PDF](https://pdf.crispmade.com)** — a pay-as-you-go API for print-ready PDF invoices, receipts, executive reports, certificates, Markdown documents, and custom HTML/CSS layouts.

Give AI coding agents and assistants (`Claude Desktop`, `Claude Code`, `Cursor`, `VS Code`, `Windsurf`, `Codex`) direct access to inspect built-in PDF templates, generate print-ready PDFs directly to local files or base64, check account credit balances, and monitor live gateway status.

- **Zero runtime dependencies** — pure Node.js 18+ ESM, starts instantly over `stdio`
- **Keyless discovery** — `list_templates`, `check_status`, and the `crispmade://pdf-templates` resource work with no API key
- **Three document modes** — built-in templates (`invoice`, `receipt`, `report`, `certificate`), themed Markdown (`clean`, `technical`, `editorial`), or custom HTML & CSS with Paged Media support
- **Predictable non-expiring credits** — 50 free test credits on signup, then one-time packs starting at `$9` for 3,000 PDFs (up to 25 pages / 10 MB per credit; failed renders deduct 0 credits)

---

## Quick Start

1. *(Optional for rendering & account balance)* Grab a free 50-credit API key at **[pdf.crispmade.com/#signup](https://pdf.crispmade.com/#signup)**.
2. Add the server to your MCP client using `npx -y github:crispmade/pdf-mcp` (Node.js 18+ required):

### Claude Desktop / Cursor / Windsurf

```json
{
  "mcpServers": {
    "crispmade-pdf": {
      "command": "npx",
      "args": ["-y", "github:crispmade/pdf-mcp"],
      "env": {
        "CRISPMADE_PDF_API_KEY": "cm_pdf_your_key"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add crispmade-pdf \
  -e CRISPMADE_PDF_API_KEY=cm_pdf_your_key \
  -- npx -y github:crispmade/pdf-mcp
```

### VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "crispmade-pdf": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "github:crispmade/pdf-mcp"],
      "env": {
        "CRISPMADE_PDF_API_KEY": "${input:crispmade_pdf_api_key}"
      }
    }
  }
}
```

> Want to test without creating an account first? Omit the `env` block — `list_templates`, `check_status`, and the `crispmade://pdf-templates` resource work immediately with zero credentials.

---

## Available Tools

| Tool | Auth Required | Description |
| --- | --- | --- |
| `list_templates` | No | Fetch all built-in PDF templates (`invoice`, `receipt`, `report`, `certificate`) with fields and sample payloads. Supports optional `category` or `template_id` filtering. |
| `check_status` | No | Probe live operational status and component latency via `GET /v1/status`. |
| `render_pdf` | `CRISPMADE_PDF_API_KEY` | Synchronously render a print-ready PDF via `POST /v1/pdf` from a built-in `template`, `markdown`, or custom `html`/`css`. Pass `output_path` to save directly to local disk, or omit it (or pass `return_mode: "base64"`) to return summary metadata plus `pdf_base64`. Failed renders deduct 0 credits. |
| `get_account` | `CRISPMADE_PDF_API_KEY` | Check remaining credit balance, `public_id`, total renders, and recent ledger entries (sensitive secret fields are automatically redacted). |

## Resources

- `crispmade://pdf-templates` — Live JSON catalog of built-in PDF templates, fields, and sample payloads.

---

## Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `CRISPMADE_PDF_API_KEY` | For `render_pdf`, `get_account` | Bearer API key (`cm_pdf_...`) |
| `CRISPMADE_PDF_API_ORIGIN` | No | Override API base URL (default: `https://pdf.crispmade.com`) |

---

## Local Development & Tests

```bash
git clone https://github.com/crispmade/pdf-mcp.git
cd pdf-mcp
npm test
```

## Links

- Live Playground: https://pdf.crispmade.com/#playground
- API Documentation: https://pdf.crispmade.com/docs
- Official Code Examples (Node / Python / Go / cURL): https://github.com/crispmade/pdf-examples
- Live System Status: https://pdf.crispmade.com/status
- CrispMade Studio: https://crispmade.com
- Support: support@crispmade.com

## License

MIT © 2026 CrispMade Studio
