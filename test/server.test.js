import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { CrispMadePdfClient, normalizeOrigin, redactAccountSecrets } from '../src/client.js';
import { createMcpServer, runStdioServer, TOOL_DEFINITIONS, RESOURCE_DEFINITIONS } from '../src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, '../bin/crispmade-pdf-mcp.js');

const SAMPLE_TEMPLATES = {
  templates: [
    {
      id: 'invoice',
      name: 'Commercial Invoice',
      category: 'Billing',
      description: 'Multi-line B2B or freelance invoice.',
      fields: ['invoiceNumber', 'fromName', 'toName', 'taxRate', 'items'],
      sample: { invoiceNumber: 'INV-2026-0418' },
    },
    {
      id: 'report',
      name: 'Executive KPI Report',
      category: 'Reports',
      description: 'Dark-header executive report with KPI cards and Markdown.',
      fields: ['title', 'subtitle', 'kpis', 'markdown'],
      sample: { title: 'Q4 Operations Brief' },
    },
    {
      id: 'certificate',
      name: 'Landscape Certificate',
      category: 'Credentials',
      description: 'Print-ready landscape certificate.',
      fields: ['organization', 'recipient', 'program', 'certificateId'],
      sample: { recipient: 'Jordan Alvarez' },
    },
  ],
};

function createMockFetch() {
  const calls = [];
  const fakePdf = Buffer.from('%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8');

  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const parsed = new URL(String(url));

    if (parsed.pathname === '/v1/templates' && init.method === 'GET') {
      return new Response(JSON.stringify(SAMPLE_TEMPLATES), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (parsed.pathname === '/v1/status' && init.method === 'GET') {
      return new Response(
        JSON.stringify({
          status: 'operational',
          checked_at: '2026-12-15T00:00:00.000Z',
          total_ms: 42,
          components: [
            { id: 'edge_gateway', status: 'operational' },
            { id: 'pdf_engine', status: 'operational', latency_ms: 35 },
            { id: 'account_ledger', status: 'operational', latency_ms: 12 },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (parsed.pathname === '/v1/account' && init.method === 'GET') {
      if (init.headers?.authorization !== 'Bearer cm_pdf_test_key') {
        return new Response(JSON.stringify({ error: 'unauthorized', message: 'Invalid API key' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          id: 'acc_pdf_123',
          public_id: 'pub_pdf_demo',
          email: 'dev@example.com',
          api_key_prefix: 'cm_pdf_test_ke',
          api_key: 'cm_pdf_full_secret_should_not_leak',
          api_key_hash: 'deadbeef_hash_should_not_leak',
          signing_secret: 'cms_secret_should_not_leak',
          session_token: 'sess_token_should_not_leak',
          credits: 49,
          total_renders: 1,
          created_at: '2026-12-15T00:00:00.000Z',
          recent_ledger: [{ delta: -1, reason: 'api_pdf', reference: 'tpl:invoice' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (parsed.pathname === '/v1/pdf' && init.method === 'POST') {
      if (init.headers?.authorization !== 'Bearer cm_pdf_test_key') {
        return new Response(JSON.stringify({ error: 'unauthorized', message: 'Invalid API key' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      const body = JSON.parse(init.body);
      if (body.template === 'bad-template') {
        return new Response(
          JSON.stringify({ error: 'unknown_template', message: 'Unknown template', credits_charged: 0 }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }

      const filename = body.filename || (body.template ? `${body.template}.pdf` : 'document.pdf');
      if (body.response_type === 'base64') {
        return new Response(
          JSON.stringify({
            ok: true,
            filename,
            pages: 2,
            bytes: fakePdf.length,
            render_ms: 148,
            credits_charged: 1,
            credits_remaining: 48,
            pdf_base64: fakePdf.toString('base64'),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response(fakePdf, {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': `inline; filename="${filename}"`,
          'x-render-ms': '132',
          'x-page-count': '3',
          'x-pdf-bytes': String(fakePdf.length),
          'x-credits-charged': '1',
          'x-credits-remaining': '48',
        },
      });
    }

    return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
  };

  return { fetchImpl, calls, fakePdf };
}

test('normalizeOrigin and redactAccountSecrets enforce validation and redaction', () => {
  assert.equal(normalizeOrigin('https://pdf.crispmade.com///'), 'https://pdf.crispmade.com');
  assert.throws(() => normalizeOrigin('ftp://pdf.crispmade.com'), /http or https/);

  const redacted = redactAccountSecrets({
    id: 'acc_1',
    api_key_prefix: 'cm_pdf_abc1234',
    api_key: 'cm_pdf_secret_value',
    api_key_hash: 'hash_val',
    signing_secret: 'secret_val',
    session_token: 'tok_val',
    credits: 50,
  });
  assert.equal(redacted.api_key_prefix, 'cm_pdf_abc1234');
  assert.equal(redacted.credits, 50);
  assert.equal(redacted.secrets_redacted, true);
  assert.equal('api_key' in redacted, false);
  assert.equal('api_key_hash' in redacted, false);
  assert.equal('signing_secret' in redacted, false);
  assert.equal('session_token' in redacted, false);
});

test('MCP protocol lifecycle: initialize, tools/list, resources/list, resources/read, ping, errors', async () => {
  const { fetchImpl } = createMockFetch();
  const client = new CrispMadePdfClient({ fetchImpl });
  const server = createMcpServer({ client });

  const init = await server.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '0.1' } },
  });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'crispmade-pdf-mcp');
  assert.equal(init.result.serverInfo.version, '1.0.0');

  const notif = await server.handleMessage({
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  });
  assert.equal(notif, null);

  const ping = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(ping.result, {});

  const list = await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.equal(list.result.tools.length, TOOL_DEFINITIONS.length);
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ['list_templates', 'check_status', 'render_pdf', 'get_account'],
  );

  const resList = await server.handleMessage({ jsonrpc: '2.0', id: 4, method: 'resources/list' });
  assert.equal(resList.result.resources.length, RESOURCE_DEFINITIONS.length);
  assert.equal(resList.result.resources[0].uri, 'crispmade://pdf-templates');

  const resRead = await server.handleMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'resources/read',
    params: { uri: 'crispmade://pdf-templates' },
  });
  assert.equal(resRead.result.contents[0].mimeType, 'application/json');
  assert.equal(JSON.parse(resRead.result.contents[0].text).templates.length, 3);

  const badRes = await server.handleMessage({
    jsonrpc: '2.0',
    id: 6,
    method: 'resources/read',
    params: { uri: 'crispmade://unknown' },
  });
  assert.equal(badRes.error.code, -32002);

  const badMethod = await server.handleMessage({
    jsonrpc: '2.0',
    id: 7,
    method: 'nonexistent/method',
  });
  assert.equal(badMethod.error.code, -32601);
});

test('tools/call covers list_templates, check_status, render_pdf (template/markdown/html + file/base64), and redacted get_account', async () => {
  const { fetchImpl, calls, fakePdf } = createMockFetch();
  const client = new CrispMadePdfClient({
    fetchImpl,
    apiKey: 'cm_pdf_test_key',
  });
  const server = createMcpServer({ client });

  // 1. list_templates category & template_id filters
  const tplCat = await server.callTool('list_templates', { category: 'billing' });
  assert.equal(tplCat.isError, undefined);
  const tplCatData = JSON.parse(tplCat.content[0].text);
  assert.equal(tplCatData.count, 1);
  assert.equal(tplCatData.templates[0].id, 'invoice');

  const tplById = await server.callTool('list_templates', { template_id: 'certificate' });
  assert.equal(JSON.parse(tplById.content[0].text).templates[0].id, 'certificate');

  const tplMissing = await server.callTool('list_templates', { template_id: 'does-not-exist' });
  assert.equal(tplMissing.isError, true);

  // 2. check_status
  const statusRes = await server.callTool('check_status', {});
  const statusData = JSON.parse(statusRes.content[0].text);
  assert.equal(statusData.status, 'operational');
  assert.equal(statusData.http_status, 200);

  // 3. render_pdf template mode -> summary + base64 (default when no output_path)
  const tplRender = await server.callTool('render_pdf', {
    template: 'invoice',
    filename: 'INV-2026-0418.pdf',
    params: { invoiceNumber: 'INV-2026-0418', items: [{ description: 'Audit', qty: 1, unitPrice: 900 }] },
    pageSize: 'Letter',
  });
  assert.equal(tplRender.isError, undefined);
  const tplRenderData = JSON.parse(tplRender.content[0].text);
  assert.equal(tplRenderData.filename, 'INV-2026-0418.pdf');
  assert.equal(tplRenderData.pages, 2);
  assert.equal(tplRenderData.credits_charged, 1);
  assert.equal(tplRenderData.credits_remaining, 48);
  assert.deepEqual(Buffer.from(tplRenderData.pdf_base64, 'base64'), fakePdf);

  const lastTplPayload = JSON.parse(calls[calls.length - 1].init.body);
  assert.equal(lastTplPayload.template, 'invoice');
  assert.equal(lastTplPayload.pageSize, 'Letter');
  assert.equal(lastTplPayload.response_type, 'base64');

  // 4. render_pdf markdown mode -> file mode (inferred from output_path)
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'crispmade-pdf-mcp-test-'));
  try {
    const outFile = path.join(tmpDir, 'nested', 'brief.pdf');
    const mdRes = await server.callTool('render_pdf', {
      markdown: '# Q4 Brief\n\nAll green.',
      title: 'Q4 Brief',
      subtitle: 'Engineering',
      author: 'Platform Team',
      theme: 'technical',
      headerText: 'Confidential',
      footerText: 'CrispMade',
      pageNumbers: true,
      output_path: outFile,
    });
    assert.equal(mdRes.isError, undefined);
    const mdData = JSON.parse(mdRes.content[0].text);
    assert.equal(mdData.saved_path, path.resolve(outFile));
    assert.equal(mdData.pages, 3);
    assert.equal(mdData.bytes, fakePdf.length);
    assert.equal('pdf_base64' in mdData, false);
    const written = await fs.readFile(outFile);
    assert.deepEqual(written, fakePdf);

    const mdPayload = JSON.parse(calls[calls.length - 1].init.body);
    assert.equal(mdPayload.theme, 'technical');
    assert.equal(mdPayload.headerText, 'Confidential');
    assert.equal(mdPayload.footerText, 'CrispMade');
    assert.equal(mdPayload.pageNumbers, true);
    assert.equal(mdPayload.response_type, undefined);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // 5. render_pdf HTML/CSS mode -> base64
  const htmlRes = await server.callTool('render_pdf', {
    html: '<h1>Custom Contract</h1><p>Signed.</p>',
    css: 'h1 { color: #1d4ed8; }',
    pageSize: 'A4',
    landscape: true,
    margin: '20mm',
    return_mode: 'base64',
  });
  assert.equal(htmlRes.isError, undefined);
  const htmlPayload = JSON.parse(calls[calls.length - 1].init.body);
  assert.equal(htmlPayload.html, '<h1>Custom Contract</h1><p>Signed.</p>');
  assert.equal(htmlPayload.css, 'h1 { color: #1d4ed8; }');
  assert.equal(htmlPayload.landscape, true);
  assert.equal(htmlPayload.margin, '20mm');

  // 6. render_pdf validation & upstream error handling
  const missingMode = await server.callTool('render_pdf', {});
  assert.equal(missingMode.isError, true);
  assert.match(missingMode.content[0].text, /Provide one of/);

  const conflictMode = await server.callTool('render_pdf', { template: 'invoice', markdown: '# Conflict' });
  assert.equal(conflictMode.isError, true);
  assert.match(conflictMode.content[0].text, /only one input mode/i);

  const missingPath = await server.callTool('render_pdf', { template: 'invoice', return_mode: 'file' });
  assert.equal(missingPath.isError, true);
  assert.match(missingPath.content[0].text, /output_path is required/);

  const badTpl = await server.callTool('render_pdf', { template: 'bad-template' });
  assert.equal(badTpl.isError, true);
  assert.match(badTpl.content[0].text, /Unknown template/);

  // 7. get_account redacts all secrets while keeping safe fields
  const accRes = await server.callTool('get_account', {});
  assert.equal(accRes.isError, undefined);
  const accText = accRes.content[0].text;
  assert.ok(!accText.includes('cm_pdf_full_secret_should_not_leak'));
  assert.ok(!accText.includes('deadbeef_hash_should_not_leak'));
  assert.ok(!accText.includes('cms_secret_should_not_leak'));
  assert.ok(!accText.includes('sess_token_should_not_leak'));
  const accData = JSON.parse(accText);
  assert.equal(accData.credits, 49);
  assert.equal(accData.api_key_prefix, 'cm_pdf_test_ke');
  assert.equal(accData.secrets_redacted, true);
});

test('keyless client allows list_templates and check_status, rejects render_pdf and get_account', async () => {
  const { fetchImpl } = createMockFetch();
  const client = new CrispMadePdfClient({ fetchImpl, apiKey: '' });
  const server = createMcpServer({ client });

  const tpl = await server.callTool('list_templates', {});
  assert.equal(tpl.isError, undefined);

  const st = await server.callTool('check_status', {});
  assert.equal(st.isError, undefined);

  const renderErr = await server.callTool('render_pdf', { markdown: '# No Key' });
  assert.equal(renderErr.isError, true);
  assert.match(renderErr.content[0].text, /CRISPMADE_PDF_API_KEY is required/);

  const accErr = await server.callTool('get_account', {});
  assert.equal(accErr.isError, true);
  assert.match(accErr.content[0].text, /CRISPMADE_PDF_API_KEY is required/);
});

test('stdio transport handles both NDJSON and Content-Length framing', async () => {
  const { fetchImpl } = createMockFetch();
  const server = createMcpServer({ client: new CrispMadePdfClient({ fetchImpl }) });

  // NDJSON framing
  const in1 = new PassThrough();
  const out1 = new PassThrough();
  const chunks1 = [];
  out1.on('data', (c) => chunks1.push(c));
  const runner1 = runStdioServer({ server, input: in1, output: out1 });
  in1.write(JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' }) + '\n');
  in1.end();
  await runner1.flush();
  const reply1 = JSON.parse(Buffer.concat(chunks1).toString('utf8').trim());
  assert.equal(reply1.id, 10);

  // Content-Length framing
  const in2 = new PassThrough();
  const out2 = new PassThrough();
  const chunks2 = [];
  out2.on('data', (c) => chunks2.push(c));
  const runner2 = runStdioServer({ server, input: in2, output: out2 });
  const body = JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'ping' });
  in2.write(`Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`);
  in2.end();
  await runner2.flush();
  const raw2 = Buffer.concat(chunks2).toString('utf8');
  assert.match(raw2, /^Content-Length: \d+\r\n\r\n/);
  const jsonPart = raw2.split('\r\n\r\n')[1];
  assert.equal(JSON.parse(jsonPart).id, 11);
});

test('CLI binary supports --version, --help, and stdio initialize + tools/list', async () => {
  // --version
  const verOut = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN_PATH, '--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (c) => (out += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out }));
  });
  assert.equal(verOut.code, 0);
  assert.equal(verOut.out.trim(), 'crispmade-pdf-mcp v1.0.0');

  // stdio initialize + tools/list
  const child = spawn(process.execPath, [BIN_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const lines = [];
  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) lines.push(JSON.parse(line));
    }
  });

  child.stdin.write(
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n',
  );
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  child.stdin.end();

  const exitCode = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(exitCode, 0);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].result.serverInfo.name, 'crispmade-pdf-mcp');
  assert.equal(lines[1].result.tools.length, 4);
});
