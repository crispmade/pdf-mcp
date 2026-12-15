#!/usr/bin/env node
import { createMcpServer, runStdioServer, SERVER_INFO } from '../src/server.js';

const args = process.argv.slice(2);

if (args.includes('--version') || args.includes('-v')) {
  process.stdout.write(`${SERVER_INFO.name} v${SERVER_INFO.version}\n`);
  process.exit(0);
}

if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(
    [
      `${SERVER_INFO.name} v${SERVER_INFO.version} — Official MCP server for CrispMade PDF`,
      '',
      'Usage:',
      '  crispmade-pdf-mcp             Start MCP stdio server',
      '  crispmade-pdf-mcp --version   Print version',
      '  crispmade-pdf-mcp --help      Show help',
      '',
      'Environment variables:',
      '  CRISPMADE_PDF_API_KEY     Bearer key (cm_pdf_...) for render_pdf and get_account',
      '  CRISPMADE_PDF_API_ORIGIN  Optional API origin (default: https://pdf.crispmade.com)',
      '',
      'Docs & free 50-credit API key: https://pdf.crispmade.com',
      '',
    ].join('\n'),
  );
  process.exit(0);
}

runStdioServer({ server: createMcpServer() });
