import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_SPREADSHEET_ID = '1zNmNffLiaPrgWVzwLgn52pEV2HsagMVTgeQEtHlpmow';
const DEFAULT_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbzd1T7OoTOWHLGtAnh9Rp1lYKLmNhcxXjoG8MFmRGiSuwTzSUSUxbs7SgBUwUAeCYuf/exec';

const ALLOWED_ACTIONS = new Set<string>([
  'ping',
  'test_connection',
  'get_all_data',
  'read_complete_suite',
  'sync_data',
  'get_products',
  'add_product',
  'update_product',
  'bulk_update_products',
  'delete_product',
  'archive_product',
  'bulk_delete_products',
  'restore_product',
  'get_companies',
  'add_company',
  'update_company',
  'archive_company',
  'delete_company',
  'sync_all_companies',
  'create_registered_companies_tab',
  'create_company_sheet',
  'get_price_history',
  'get_photos',
  'add_photo',
  'update_photo',
  'delete_photo',
  'get_compat',
  'add_compat',
  'update_compat',
  'delete_compat',
  'save_quiz_result',
  'save_quiz_progress',
  'clear_quiz_progress',
  'get_quiz_history',
  'get_quiz_progress',
  'get_settings',
  'update_settings',
  'get_sync_status',
  'backup_complete',
  'backup_all_in_one',
  'batch_backup_all',
  'dedupe_products',
]);

const READ_ONLY_GET_ACTIONS = new Set<string>([
  'ping',
  'test_connection',
  'get_all_data',
  'read_complete_suite',
  'sync_data',
  'get_products',
  'get_companies',
  'get_price_history',
  'get_photos',
  'get_compat',
  'get_quiz_history',
  'get_quiz_progress',
  'get_settings',
  'get_sync_status',
]);

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_AUTH_FAILURES = 10;
const AUTH_LOCKOUT_MS = 5 * 60 * 1000;

export function validateAppsScriptUrl(rawUrl: string): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'Google Apps Script Web App URL is empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Invalid Google Apps Script URL format.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Apps Script endpoint must use HTTPS.' };
  }
  if (parsed.hostname !== 'script.google.com' && parsed.hostname !== 'script.googleusercontent.com') {
    return { ok: false, reason: 'URL host must be script.google.com.' };
  }
  if (!/^\/macros\/(u\/\d+\/)?s\/[a-zA-Z0-9_-]+\/exec$/.test(parsed.pathname)) {
    return { ok: false, reason: 'Apps Script URL must end with /macros/s/<DEPLOYMENT_ID>/exec.' };
  }
  return { ok: true, url: parsed.toString() };
}

function maskUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const parts = u.pathname.split('/');
    const idx = parts.indexOf('s');
    if (idx !== -1 && parts[idx + 1]) {
      const id = parts[idx + 1];
      parts[idx + 1] = id.length > 14 ? `${id.slice(0, 8)}...${id.slice(-4)}` : id;
    }
    return `${u.origin}${parts.join('/')}`;
  } catch {
    return 'unconfigured';
  }
}

function hashPasscodeScrypt(passcode: string, saltHex: string): Buffer {
  return crypto.scryptSync(passcode, saltHex, 64);
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const ha = sha256Buffer(a);
  const hb = sha256Buffer(b);
  return crypto.timingSafeEqual(ha, hb);
}

export const DEFAULT_UPSTREAM_TIMEOUT_MS = 90_000;

async function forwardToAppsScript(
  targetUrl: string,
  action: string,
  payload: Record<string, unknown>,
  requestId?: string,
  upstreamTimeoutMs: number = DEFAULT_UPSTREAM_TIMEOUT_MS
): Promise<{ status: number; body: Record<string, unknown> }> {
  const sharedSecret = (process.env.APPS_SCRIPT_SHARED_SECRET || '').trim();
  if (!sharedSecret) {
    return {
      status: 503,
      body: {
        success: false,
        errorCode: 'SERVER_SECRET_NOT_CONFIGURED',
        message:
          'Server environment variable APPS_SCRIPT_SHARED_SECRET is not configured. Configure it before calling Google Apps Script.',
        timestamp: new Date().toISOString(),
      },
    };
  }

  // Strip any accidental client-supplied secret fields before attaching the server secret
  const sanitizedPayload: Record<string, unknown> = { ...payload };
  delete sanitizedPayload.apiSecret;
  delete sanitizedPayload.secret;
  delete sanitizedPayload.token;

  const outboundBody: Record<string, unknown> = {
    ...sanitizedPayload,
    action,
    ...(requestId ? { requestId } : {}),
    apiSecret: sharedSecret,
  };

  const effectiveTimeoutMs = Math.max(50, Math.round(upstreamTimeoutMs));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(outboundBody),
      redirect: 'follow',
      signal: controller.signal,
    });

    const text = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    if (!parsed) {
      const looksLikeLogin =
        text.includes('accounts.google.com') || text.includes('ServiceLogin') || text.includes('Sign in');
      return {
        status: response.ok ? 502 : response.status,
        body: {
          success: false,
          errorCode: looksLikeLogin ? 'APPS_SCRIPT_AUTH_PAGE' : 'INVALID_UPSTREAM_RESPONSE',
          message: looksLikeLogin
            ? 'Google Apps Script returned a login page. Ensure Web App is deployed with "Execute as: Me" and "Who has access: Anyone".'
            : `Apps Script returned non-JSON response (HTTP ${response.status}). Ensure latest Code.gs is saved and redeployed.`,
          timestamp: new Date().toISOString(),
        },
      };
    }

    const success = parsed.success !== false;
    const message =
      typeof parsed.message === 'string' && parsed.message
        ? parsed.message
        : typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : success
        ? `Action "${action}" completed.`
        : `Action "${action}" failed.`;

    let statusCode = 200;
    if (!success) {
      if (parsed.errorCode === 'UNAUTHORIZED' || parsed.errorCode === 'SECRET_NOT_CONFIGURED') {
        statusCode = 401;
      } else if (parsed.errorCode === 'DATABASE_BUSY') {
        statusCode = 503;
      } else if (parsed.errorCode === 'NOT_FOUND') {
        statusCode = 404;
      } else if (parsed.errorCode === 'DUPLICATE_PRODUCT' || parsed.errorCode === 'DUPLICATE_PRODUCT_ID') {
        statusCode = 409;
      } else {
        statusCode = 400;
      }
    }

    return {
      status: statusCode,
      body: {
        success,
        message,
        data: parsed.data !== undefined ? parsed.data : parsed,
        errorCode: parsed.errorCode,
        timestamp: parsed.timestamp || new Date().toISOString(),
      },
    };
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const timeoutLabel =
      effectiveTimeoutMs >= 1000
        ? `${Math.round(effectiveTimeoutMs / 1000)}s`
        : `${effectiveTimeoutMs}ms`;
    return {
      status: 504,
      body: {
        success: false,
        errorCode: isAbort ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_NETWORK_ERROR',
        message: isAbort
          ? `Google Apps Script timed out after ${timeoutLabel}.`
          : `Failed to reach Google Apps Script: ${err instanceof Error ? err.message : String(err)}`,
        timestamp: new Date().toISOString(),
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function createApp(options: { upstreamTimeoutMs?: number } = {}) {
  const upstreamTimeoutMs = options.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  // Per-server signing key & runtime passcode store (used only when APP_ACCESS_PASSCODE env var is unset)
  const signingSecret =
    (process.env.SESSION_SIGNING_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
  let claimedPasscodeHash: { salt: string; hashHex: string } | null = null;
  const revokedTokens = new Set<string>();
  const failedAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

  const getEnvPasscode = () => (process.env.APP_ACCESS_PASSCODE || '').trim();
  const isPasscodeConfigured = () => Boolean(getEnvPasscode()) || claimedPasscodeHash !== null;

  const issueBearerToken = () => {
    const now = Date.now();
    const exp = now + SESSION_TTL_MS;
    const jti = crypto.randomUUID();
    const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payloadB64 = Buffer.from(JSON.stringify({ sub: 'proxy_owner', iat: now, exp, jti })).toString('base64url');
    const sig = crypto
      .createHmac('sha256', signingSecret)
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64url');
    return { token: `${headerB64}.${payloadB64}.${sig}`, expiresAt: new Date(exp).toISOString() };
  };

  const verifyBearerToken = (authHeader?: string): { valid: boolean; jti?: string } => {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return { valid: false };
    const token = authHeader.slice(7).trim();
    const parts = token.split('.');
    if (parts.length !== 3) return { valid: false };
    const [headerB64, payloadB64, sigB64] = parts;
    const expectedSig = crypto
      .createHmac('sha256', signingSecret)
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64url');

    const sigBuf = Buffer.from(sigB64, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { valid: false };
    }

    try {
      const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
        exp?: number;
        jti?: string;
        sub?: string;
      };
      if (!payload || typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
        return { valid: false };
      }
      if (!payload.jti || revokedTokens.has(payload.jti)) {
        return { valid: false };
      }
      return { valid: true, jti: payload.jti };
    } catch {
      return { valid: false };
    }
  };

  const requireProxyAuth = (req: Request, res: Response, next: NextFunction) => {
    const check = verifyBearerToken(req.headers.authorization);
    if (!check.valid) {
      res.status(401).json({
        success: false,
        errorCode: 'UNAUTHORIZED_PROXY_ACCESS',
        message: 'User authorization required. Unlock the proxy session with your access passcode first.',
        setupRequired: !isPasscodeConfigured(),
        timestamp: new Date().toISOString(),
      });
      return;
    }
    next();
  };

  app.get('/api/auth/status', (req: Request, res: Response) => {
    const tokenCheck = verifyBearerToken(req.headers.authorization);
    const envSet = Boolean(getEnvPasscode());
    const setupRequired = !isPasscodeConfigured();
    res.json({
      success: true,
      authenticated: tokenCheck.valid,
      setupRequired,
      mode: envSet ? 'env_passcode' : claimedPasscodeHash ? 'claimed_passcode' : 'setup_needed',
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/auth/setup', (req: Request, res: Response) => {
    if (isPasscodeConfigured()) {
      res.status(409).json({
        success: false,
        errorCode: 'PASSCODE_ALREADY_CONFIGURED',
        message: 'Proxy access passcode is already configured. Please sign in with it.',
        timestamp: new Date().toISOString(),
      });
      return;
    }
    const passcode = String(req.body?.passcode || '').trim();
    if (passcode.length < 6) {
      res.status(400).json({
        success: false,
        errorCode: 'VALIDATION_ERROR',
        message: 'Choose an access passcode at least 6 characters long.',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hashHex = hashPasscodeScrypt(passcode, salt).toString('hex');
    claimedPasscodeHash = { salt, hashHex };
    const session = issueBearerToken();
    res.status(201).json({
      success: true,
      token: session.token,
      expiresAt: session.expiresAt,
      message: 'Proxy access passcode configured and session unlocked.',
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const attempts = failedAttemptsByIp.get(clientIp);
    if (attempts && attempts.resetAt > now && attempts.count >= MAX_AUTH_FAILURES) {
      res.status(429).json({
        success: false,
        errorCode: 'TOO_MANY_ATTEMPTS',
        message: 'Too many incorrect passcode attempts. Wait a few minutes and try again.',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (!isPasscodeConfigured()) {
      res.status(403).json({
        success: false,
        errorCode: 'PASSCODE_NOT_CONFIGURED',
        message: 'No access passcode has been set yet. Create your initial passcode first.',
        setupRequired: true,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const passcode = String(req.body?.passcode || '').trim();
    if (!passcode) {
      res.status(400).json({
        success: false,
        errorCode: 'VALIDATION_ERROR',
        message: 'Passcode is required.',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    let validPasscode = false;
    const envPass = getEnvPasscode();
    if (envPass) {
      validPasscode = timingSafeCompareStrings(passcode, envPass);
    } else if (claimedPasscodeHash) {
      const candidate = hashPasscodeScrypt(passcode, claimedPasscodeHash.salt);
      const expected = Buffer.from(claimedPasscodeHash.hashHex, 'hex');
      validPasscode = candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
    }

    if (!validPasscode) {
      const prev = attempts && attempts.resetAt > now ? attempts : { count: 0, resetAt: now + AUTH_LOCKOUT_MS };
      failedAttemptsByIp.set(clientIp, { count: prev.count + 1, resetAt: prev.resetAt });
      res.status(401).json({
        success: false,
        errorCode: 'INVALID_PASSCODE',
        message: 'Incorrect access passcode.',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    failedAttemptsByIp.delete(clientIp);
    const session = issueBearerToken();
    res.json({
      success: true,
      token: session.token,
      expiresAt: session.expiresAt,
      message: 'Authorized access to Google Sheets proxy granted.',
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const check = verifyBearerToken(req.headers.authorization);
    if (check.jti) {
      revokedTokens.add(check.jti);
    }
    res.json({
      success: true,
      message: 'Session locked cleanly.',
      timestamp: new Date().toISOString(),
    });
  });

  // Protect ALL /api/sheets/* endpoints behind bearer token authorization
  app.use('/api/sheets', requireProxyAuth);

  app.get('/api/sheets/health', (_req: Request, res: Response) => {
    const configuredUrl = (process.env.GOOGLE_APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT_URL).trim();
    const spreadsheetId = (process.env.GOOGLE_SPREADSHEET_ID || DEFAULT_SPREADSHEET_ID).trim();
    const hasSecret = Boolean((process.env.APPS_SCRIPT_SHARED_SECRET || '').trim());
    const urlCheck = validateAppsScriptUrl(configuredUrl);
    res.json({
      success: true,
      spreadsheetId,
      hasSecret,
      urlValid: urlCheck.ok,
      maskedUrl: maskUrl(configuredUrl),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/sheets/action', async (req: Request, res: Response) => {
    const action = String(req.query.action || 'ping').trim().toLowerCase();
    if (!READ_ONLY_GET_ACTIONS.has(action)) {
      res.status(400).json({
        success: false,
        errorCode: 'INVALID_ACTION',
        message: `GET /api/sheets/action only permits read actions. Received "${action}".`,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const overrideUrl = typeof req.query.overrideUrl === 'string' ? req.query.overrideUrl.trim() : '';
    const rawTarget = overrideUrl || (process.env.GOOGLE_APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT_URL).trim();
    const valid = validateAppsScriptUrl(rawTarget);
    if (!valid.ok) {
      res.status(400).json({
        success: false,
        errorCode: 'INVALID_SCRIPT_URL',
        message: valid.reason,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const result = await forwardToAppsScript(valid.url, action, {}, undefined, upstreamTimeoutMs);
    res.status(result.status).json(result.body);
  });

  app.post('/api/sheets/action', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      action?: string;
      payload?: Record<string, unknown>;
      overrideUrl?: string;
      requestId?: string;
    };
    const action = String(body.action || '').trim().toLowerCase();
    if (!action || !ALLOWED_ACTIONS.has(action)) {
      res.status(400).json({
        success: false,
        errorCode: 'INVALID_ACTION',
        message: `Unsupported or missing action "${action}".`,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const overrideUrl = typeof body.overrideUrl === 'string' ? body.overrideUrl.trim() : '';
    const rawTarget = overrideUrl || (process.env.GOOGLE_APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT_URL).trim();
    const valid = validateAppsScriptUrl(rawTarget);
    if (!valid.ok) {
      res.status(400).json({
        success: false,
        errorCode: 'INVALID_SCRIPT_URL',
        message: valid.reason,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const safePayload =
      body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload) ? body.payload : {};

    const result = await forwardToAppsScript(valid.url, action, safePayload, body.requestId, upstreamTimeoutMs);
    res.status(result.status).json(result.body);
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const PORT = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
  });
}

// Allow importing createApp / validateAppsScriptUrl in tests without starting the port listener
const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
