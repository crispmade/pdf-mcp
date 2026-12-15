export const DEFAULT_ORIGIN = 'https://pdf.crispmade.com';

const REDACTED_KEY_PATTERN = /(^api_key$|_api_key$|secret|token|password|private_key|_hash$)/i;

export function normalizeOrigin(origin = DEFAULT_ORIGIN) {
  const cleaned = String(origin || DEFAULT_ORIGIN).trim().replace(/\/+$/, '');
  const parsed = new URL(cleaned);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('CrispMade PDF API origin must use http or https.');
  }
  return cleaned;
}

export function redactAccountSecrets(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return data;
  }
  const safe = {};
  let redactedCount = 0;
  for (const [key, value] of Object.entries(data)) {
    if (key !== 'api_key_prefix' && REDACTED_KEY_PATTERN.test(key)) {
      if (value !== undefined && value !== null && value !== '') {
        redactedCount++;
      }
      continue;
    }
    safe[key] = value;
  }
  if (redactedCount > 0) {
    safe.secrets_redacted = true;
  }
  return safe;
}

function parseFilenameFromDisposition(headerValue, fallback = 'document.pdf') {
  const raw = String(headerValue || '');
  const quoted = raw.match(/filename="([^"]+)"/i);
  if (quoted && quoted[1]) return quoted[1];
  const bare = raw.match(/filename=([^;\s]+)/i);
  if (bare && bare[1]) return bare[1];
  return fallback;
}

export class CrispMadePdfClient {
  constructor({
    origin = process.env.CRISPMADE_PDF_API_ORIGIN || DEFAULT_ORIGIN,
    apiKey = process.env.CRISPMADE_PDF_API_KEY || '',
    fetchImpl = globalThis.fetch,
    timeoutMs = 30_000,
    userAgent = 'crispmade-pdf-mcp/1.0.0',
  } = {}) {
    this.origin = normalizeOrigin(origin);
    this.apiKey = String(apiKey || '').trim();
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.userAgent = userAgent;
  }

  async _request(path, { method = 'GET', headers = {}, body, auth = false } = {}) {
    const reqHeaders = {
      'user-agent': this.userAgent,
      ...headers,
    };

    if (auth) {
      if (!this.apiKey) {
        throw new Error(
          'CRISPMADE_PDF_API_KEY is required for this operation. Sign up for 50 free credits at https://pdf.crispmade.com/#signup.',
        );
      }
      reqHeaders.authorization = `Bearer ${this.apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.origin}${path}`, {
        method,
        headers: reqHeaders,
        body,
        signal: controller.signal,
      });
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  async listTemplates() {
    const res = await this._request('/v1/templates', { method: 'GET' });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      throw new Error(data?.message || `Failed to fetch templates (HTTP ${res.status})`);
    }
    return data;
  }

  async checkStatus() {
    const res = await this._request('/v1/status', { method: 'GET' });
    const data = await res.json().catch(() => null);
    if (!data) {
      throw new Error(`Failed to read status endpoint (HTTP ${res.status})`);
    }
    return { http_status: res.status, ...data };
  }

  async getAccount() {
    const res = await this._request('/v1/account', { method: 'GET', auth: true });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      throw new Error(data?.message || `Account lookup failed (HTTP ${res.status})`);
    }
    return redactAccountSecrets(data);
  }

  async renderPdf({
    template,
    params,
    markdown,
    title,
    subtitle,
    author,
    theme,
    headerText,
    footerText,
    pageNumbers,
    html,
    css,
    pageSize,
    landscape,
    margin,
    filename,
    responseType = 'binary',
  }) {
    const hasTemplate = typeof template === 'string' && template.trim().length > 0;
    const hasMarkdown = typeof markdown === 'string' && markdown.trim().length > 0;
    const hasHtml = typeof html === 'string' && html.trim().length > 0;
    const modeCount = Number(hasTemplate) + Number(hasMarkdown) + Number(hasHtml);

    if (modeCount === 0) {
      throw new Error('Provide one of "template", "markdown", or "html".');
    }
    if (modeCount > 1) {
      throw new Error('Provide only one input mode: "template", "markdown", or "html".');
    }

    const payload = {};
    if (hasTemplate) {
      payload.template = template.trim();
      if (params && typeof params === 'object') {
        payload.params = params;
      }
    } else if (hasMarkdown) {
      payload.markdown = markdown;
      if (title !== undefined) payload.title = String(title);
      if (subtitle !== undefined) payload.subtitle = String(subtitle);
      if (author !== undefined) payload.author = String(author);
      if (theme !== undefined) payload.theme = String(theme);
      if (headerText !== undefined) payload.headerText = String(headerText);
      if (footerText !== undefined) payload.footerText = String(footerText);
      if (pageNumbers !== undefined) payload.pageNumbers = Boolean(pageNumbers);
    } else {
      payload.html = html;
      if (css !== undefined) payload.css = String(css);
    }

    if (pageSize !== undefined) payload.pageSize = String(pageSize);
    if (landscape !== undefined) payload.landscape = Boolean(landscape);
    if (margin !== undefined) payload.margin = String(margin);
    if (filename !== undefined && String(filename).trim() !== '') {
      payload.filename = String(filename).trim();
    }

    const wantBase64 = String(responseType || 'binary').toLowerCase() === 'base64';
    if (wantBase64) {
      payload.response_type = 'base64';
    }

    const res = await this._request('/v1/pdf', {
      method: 'POST',
      auth: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok) {
      const err = contentType.includes('application/json')
        ? await res.json().catch(() => null)
        : null;
      throw new Error(
        err?.message || `PDF render failed with HTTP ${res.status} (0 credits charged).`,
      );
    }

    if (wantBase64 || contentType.includes('application/json')) {
      const data = await res.json();
      return {
        kind: 'base64',
        data: {
          ok: true,
          filename: data.filename || payload.filename || (hasTemplate ? `${payload.template}.pdf` : 'document.pdf'),
          pages: Number(data.pages ?? 1),
          bytes: Number(data.bytes ?? 0),
          content_type: 'application/pdf',
          render_ms: Number(data.render_ms ?? 0),
          credits_charged: Number(data.credits_charged ?? 1),
          credits_remaining: data.credits_remaining ?? null,
          pdf_base64: data.pdf_base64 || '',
        },
      };
    }

    const bytes = Buffer.from(await res.arrayBuffer());
    const fallbackName = payload.filename || (hasTemplate ? `${payload.template}.pdf` : 'document.pdf');
    return {
      kind: 'binary',
      bytes,
      contentType: contentType.split(';')[0] || 'application/pdf',
      filename: parseFilenameFromDisposition(res.headers.get('content-disposition'), fallbackName),
      pages: Number(res.headers.get('x-page-count') || 1),
      renderMs: Number(res.headers.get('x-render-ms') || 0),
      creditsCharged: Number(res.headers.get('x-credits-charged') || 1),
      creditsRemaining: res.headers.get('x-credits-remaining')
        ? Number(res.headers.get('x-credits-remaining'))
        : null,
    };
  }
}
