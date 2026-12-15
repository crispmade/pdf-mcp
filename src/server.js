import fs from 'node:fs/promises';
import path from 'node:path';
import { CrispMadePdfClient } from './client.js';

export const SERVER_INFO = {
  name: 'crispmade-pdf-mcp',
  version: '1.0.0',
};

const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];

export const TOOL_DEFINITIONS = [
  {
    name: 'list_templates',
    description:
      'List built-in CrispMade PDF templates (invoice, receipt, report, certificate) with their IDs, categories, accepted fields, and sample values. No API key required.',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Optional case-insensitive category filter (e.g. "Billing", "Reports", "Credentials").',
        },
        template_id: {
          type: 'string',
          description: 'Optional exact template ID (e.g. "invoice", "receipt", "report", "certificate") to inspect a single template.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'check_status',
    description:
      'Run a live operational health check against CrispMade PDF (edge API gateway, document rendering engine, and account ledger latency). No API key required.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'render_pdf',
    description:
      'Render a print-ready PDF via POST /v1/pdf from a built-in template, Markdown document, or custom HTML/CSS. Requires CRISPMADE_PDF_API_KEY. Every successful PDF (up to 25 pages / 10 MB) deducts 1 credit; failed renders always cost 0 credits. Pass output_path to save directly to local disk, or omit it (or set return_mode="base64") to receive summary metadata + base64 PDF.',
    inputSchema: {
      type: 'object',
      properties: {
        template: {
          type: 'string',
          description: 'Built-in template ID ("invoice", "receipt", "report", or "certificate"). Provide exactly one of template, markdown, or html.',
        },
        params: {
          type: 'object',
          description: 'Field values for the selected built-in template (call list_templates to see field names and sample payloads).',
        },
        markdown: {
          type: 'string',
          description: 'Markdown document source (supports GitHub-flavored tables, fenced code blocks, and callouts). Provide exactly one of template, markdown, or html.',
        },
        title: {
          type: 'string',
          description: 'Optional cover/header title for Markdown mode.',
        },
        subtitle: {
          type: 'string',
          description: 'Optional subtitle for Markdown mode.',
        },
        author: {
          type: 'string',
          description: 'Optional author line for Markdown mode.',
        },
        theme: {
          type: 'string',
          enum: ['clean', 'technical', 'editorial'],
          description: 'Optional typography theme for Markdown mode ("clean", "technical", or "editorial").',
        },
        headerText: {
          type: 'string',
          description: 'Optional running header text for Markdown mode.',
        },
        footerText: {
          type: 'string',
          description: 'Optional running footer text for Markdown mode.',
        },
        pageNumbers: {
          type: 'boolean',
          description: 'Optional toggle for automatic page numbers in Markdown mode.',
        },
        html: {
          type: 'string',
          description: 'Custom HTML document (supports CSS Paged Media, Flexbox, and Grid; external network URLs are sandbox-blocked). Provide exactly one of template, markdown, or html.',
        },
        css: {
          type: 'string',
          description: 'Optional custom stylesheet for HTML mode.',
        },
        pageSize: {
          type: 'string',
          enum: ['A4', 'Letter'],
          description: 'Page size: "A4" (default) or "Letter".',
        },
        landscape: {
          type: 'boolean',
          description: 'Optional orientation flag (default false; certificate template uses landscape automatically).',
        },
        margin: {
          type: 'string',
          description: 'Optional page margin (e.g. "16mm" or "20mm 16mm").',
        },
        filename: {
          type: 'string',
          description: 'Optional filename hint (e.g. "INV-2026-0418.pdf").',
        },
        return_mode: {
          type: 'string',
          enum: ['file', 'base64'],
          description:
            '"file": save rendered PDF to output_path and return compact summary metadata; "base64": return summary metadata plus pdf_base64. Defaults to "file" when output_path is provided, otherwise "base64".',
        },
        output_path: {
          type: 'string',
          description: 'Local file path where the rendered PDF will be saved (required when return_mode is "file"). Parent directories are created automatically.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_account',
    description:
      'Fetch current CrispMade PDF credit balance, public_id, total renders, and recent credit ledger entries. Requires CRISPMADE_PDF_API_KEY. Sensitive secret fields are automatically redacted.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

export const RESOURCE_DEFINITIONS = [
  {
    uri: 'crispmade://pdf-templates',
    name: 'CrispMade PDF Templates Catalog',
    description: 'Live JSON catalog of all built-in CrispMade PDF templates, fields, and sample payloads.',
    mimeType: 'application/json',
  },
];

function okText(payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return {
    content: [{ type: 'text', text }],
  };
}

function errText(message) {
  return {
    isError: true,
    content: [{ type: 'text', text: String(message || 'Unknown error') }],
  };
}

export function createMcpServer({ client = new CrispMadePdfClient() } = {}) {
  async function callTool(name, args = {}) {
    try {
      if (name === 'list_templates') {
        const data = await client.listTemplates();
        let templates = Array.isArray(data.templates) ? data.templates : [];
        if (args.template_id) {
          const wanted = String(args.template_id).trim().toLowerCase();
          templates = templates.filter((t) => String(t.id).toLowerCase() === wanted);
          if (templates.length === 0) {
            return errText(`Template "${args.template_id}" not found. Call list_templates without filters to see all available IDs.`);
          }
        } else if (args.category) {
          const needle = String(args.category).trim().toLowerCase();
          templates = templates.filter((t) => String(t.category || '').toLowerCase().includes(needle));
        }
        return okText({ count: templates.length, templates });
      }

      if (name === 'check_status') {
        const status = await client.checkStatus();
        return okText(status);
      }

      if (name === 'render_pdf') {
        const explicitMode = args.return_mode ? String(args.return_mode).toLowerCase() : '';
        const hasOutputPath = typeof args.output_path === 'string' && args.output_path.trim().length > 0;
        const returnMode = explicitMode || (hasOutputPath ? 'file' : 'base64');

        if (returnMode !== 'file' && returnMode !== 'base64') {
          return errText('return_mode must be either "file" or "base64".');
        }
        if (returnMode === 'file' && !hasOutputPath) {
          return errText('output_path is required when return_mode is "file".');
        }

        const res = await client.renderPdf({
          template: args.template,
          params: args.params,
          markdown: args.markdown,
          title: args.title,
          subtitle: args.subtitle,
          author: args.author,
          theme: args.theme,
          headerText: args.headerText ?? args.header_text,
          footerText: args.footerText ?? args.footer_text,
          pageNumbers: args.pageNumbers ?? args.page_numbers,
          html: args.html,
          css: args.css,
          pageSize: args.pageSize ?? args.page_size,
          landscape: args.landscape,
          margin: args.margin,
          filename: args.filename,
          responseType: returnMode === 'base64' ? 'base64' : 'binary',
        });

        if (returnMode === 'file') {
          const pdfBytes = res.kind === 'binary'
            ? res.bytes
            : Buffer.from(res.data.pdf_base64 || '', 'base64');
          const resolved = path.resolve(String(args.output_path).trim());
          await fs.mkdir(path.dirname(resolved), { recursive: true });
          await fs.writeFile(resolved, pdfBytes);
          return okText({
            saved_path: resolved,
            filename: res.kind === 'binary' ? res.filename : res.data.filename,
            pages: res.kind === 'binary' ? res.pages : res.data.pages,
            bytes: pdfBytes.length,
            content_type: 'application/pdf',
            render_ms: res.kind === 'binary' ? res.renderMs : res.data.render_ms,
            credits_charged: res.kind === 'binary' ? res.creditsCharged : res.data.credits_charged,
            credits_remaining: res.kind === 'binary' ? res.creditsRemaining : res.data.credits_remaining,
          });
        }

        if (res.kind === 'base64') {
          return okText(res.data);
        }

        return okText({
          ok: true,
          filename: res.filename,
          pages: res.pages,
          bytes: res.bytes.length,
          content_type: res.contentType,
          render_ms: res.renderMs,
          credits_charged: res.creditsCharged,
          credits_remaining: res.creditsRemaining,
          pdf_base64: res.bytes.toString('base64'),
        });
      }

      if (name === 'get_account') {
        const account = await client.getAccount();
        return okText(account);
      }

      return errText(`Unknown tool: ${name}`);
    } catch (err) {
      return errText(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }

    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    if (typeof method !== 'string') {
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid Request: missing method' },
      };
    }

    // Notifications require no response
    if (method === 'notifications/initialized' || method === 'notifications/cancelled' || method.startsWith('notifications/')) {
      return null;
    }

    if (method === 'initialize') {
      const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '';
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];

      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions:
            'Use list_templates to inspect CrispMade PDF built-in templates and fields, render_pdf to generate print-ready PDFs from templates, Markdown, or HTML/CSS (save to output_path or return summary + base64), get_account to inspect credit balance, and check_status for live API health.',
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: TOOL_DEFINITIONS },
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      if (typeof toolName !== 'string' || !toolName) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: tool name is required' },
        };
      }
      const result = await callTool(toolName, toolArgs);
      return { jsonrpc: '2.0', id, result };
    }

    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { resources: RESOURCE_DEFINITIONS },
      };
    }

    if (method === 'resources/read') {
      const uri = params?.uri;
      if (uri !== 'crispmade://pdf-templates') {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32002, message: `Resource not found: ${uri}` },
        };
      }
      try {
        const data = await client.listTemplates();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(data, null, 2),
              },
            ],
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
        };
      }
    }

    if (method === 'prompts/list') {
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    }

    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  return { handleMessage, callTool };
}

/**
 * Attach stdio transport supporting both NDJSON (MCP standard) and Content-Length framed JSON-RPC.
 */
export function runStdioServer({
  server = createMcpServer(),
  input = process.stdin,
  output = process.stdout,
} = {}) {
  let buffer = Buffer.alloc(0);
  let framingMode = 'ndjson'; // auto-switches to 'content-length' if client uses LSP framing
  let processing = Promise.resolve();

  function writeMessage(payload) {
    const json = JSON.stringify(payload);
    if (framingMode === 'content-length') {
      const bytes = Buffer.byteLength(json, 'utf8');
      output.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
    } else {
      output.write(`${json}\n`);
    }
  }

  function enqueueRawMessage(rawText) {
    processing = processing.then(async () => {
      const trimmed = rawText.trim();
      if (!trimmed) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        writeMessage({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        });
        return;
      }

      if (Array.isArray(parsed)) {
        const replies = [];
        for (const item of parsed) {
          const reply = await server.handleMessage(item);
          if (reply !== null) replies.push(reply);
        }
        if (replies.length > 0) writeMessage(replies);
        return;
      }

      const reply = await server.handleMessage(parsed);
      if (reply !== null) writeMessage(reply);
    });
  }

  function drainBuffer() {
    while (buffer.length > 0) {
      // Skip leading CR/LF between messages
      let start = 0;
      while (start < buffer.length && (buffer[start] === 0x0d || buffer[start] === 0x0a)) {
        start++;
      }
      if (start > 0) {
        buffer = buffer.subarray(start);
        if (buffer.length === 0) return;
      }

      // Detect Content-Length header framing
      const headPreview = buffer.subarray(0, Math.min(32, buffer.length)).toString('ascii');
      if (/^Content-Length:/i.test(headPreview)) {
        const sepIdx = buffer.indexOf('\r\n\r\n');
        const altSepIdx = sepIdx === -1 ? buffer.indexOf('\n\n') : -1;
        const headerEnd = sepIdx !== -1 ? sepIdx : altSepIdx;
        const sepLen = sepIdx !== -1 ? 4 : 2;
        if (headerEnd === -1) return;

        const headerStr = buffer.subarray(0, headerEnd).toString('ascii');
        const match = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(headerEnd + sepLen);
          continue;
        }
        const contentLen = Number(match[1]);
        const totalLen = headerEnd + sepLen + contentLen;
        if (buffer.length < totalLen) return;

        framingMode = 'content-length';
        const bodyText = buffer.subarray(headerEnd + sepLen, totalLen).toString('utf8');
        buffer = buffer.subarray(totalLen);
        enqueueRawMessage(bodyText);
        continue;
      }

      // NDJSON framing (one JSON-RPC message per newline)
      const nlIdx = buffer.indexOf(0x0a);
      if (nlIdx === -1) return;
      const line = buffer.subarray(0, nlIdx).toString('utf8');
      buffer = buffer.subarray(nlIdx + 1);
      enqueueRawMessage(line);
    }
  }

  input.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    drainBuffer();
  });

  input.on('end', () => {
    if (buffer.length > 0) {
      const leftover = buffer.toString('utf8').trim();
      buffer = Buffer.alloc(0);
      if (leftover && !/^Content-Length:/i.test(leftover)) {
        enqueueRawMessage(leftover);
      }
    }
  });

  return {
    flush: () => processing,
  };
}
