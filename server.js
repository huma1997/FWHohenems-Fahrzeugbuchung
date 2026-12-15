import express from 'express';
import pg from 'pg';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { Pool } = pg;
const app = express();
const port = Number(process.env.PORT ?? 3000);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const publicDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const managerUsername = process.env.MANAGER_USERNAME ?? 'fuhrparkmanager';
const managerPassword = process.env.MANAGER_PASSWORD ?? '';
const sessionSecret = process.env.SESSION_SECRET ?? randomBytes(32).toString('hex');
const sessionCookie = 'manager_session';
const sessionDurationSeconds = 8 * 60 * 60;
const loginAttempts = new Map();

app.use(express.json({ limit: '32kb' }));
app.use(express.static(publicDirectory));

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function signSession(payload) {
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', sessionSecret).update(encodedPayload).digest('base64url');
  return `${encodedPayload}.${signature}`;
}

function readSession(request) {
  const cookie = request.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${sessionCookie}=`))?.slice(sessionCookie.length + 1);
  if (!cookie) return null;

  const [encodedPayload, providedSignature] = cookie.split('.');
  if (!encodedPayload || !providedSignature) return null;
  const expectedSignature = createHmac('sha256', sessionSecret).update(encodedPayload).digest('base64url');
  if (!safeEqual(providedSignature, expectedSignature)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString());
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

function setSessionCookie(response, token) {
  const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
  response.setHeader('Set-Cookie', `${sessionCookie}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${sessionDurationSeconds}${secure}`);
}

function requireManager(request, response, next) {
  const session = readSession(request);
  if (!session) return response.status(401).json({ error: 'Manager-Anmeldung erforderlich.' });
  request.manager = session;
  next();
}

function isRateLimited(ip) {
  const attempt = loginAttempts.get(ip);
  if (!attempt) return false;
  if (attempt.resetAt <= Date.now()) {
    loginAttempts.delete(ip);
    return false;
  }
  return attempt.count >= 5;
}

function recordLoginFailure(ip) {
  const attempt = loginAttempts.get(ip);
  if (!attempt || attempt.resetAt <= Date.now()) {
    loginAttempts.set(ip, { count: 1, resetAt: Date.now() + 15 * 60 * 1000 });
  } else {
    attempt.count += 1;
  }
}

function parseWindow(startValue, endValue) {
  if (!startValue && !endValue) return null;
  if (!startValue || !endValue) return null;

  const start = new Date(startValue);
  const end = new Date(endValue);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) return null;
  return { start, end };
}

app.get('/api/health', async (_request, response, next) => {
  try {
    await pool.query('SELECT 1');
    response.json({ status: 'ok' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/auth/session', (request, response) => {
  const session = readSession(request);
  response.json({ authenticated: Boolean(session), username: session?.username ?? null });
});

app.post('/api/auth/login', (request, response) => {
  if (!managerPassword) {
    return response.status(503).json({ error: 'Manager-Zugang ist noch nicht konfiguriert.' });
  }
  if (isRateLimited(request.ip)) {
    return response.status(429).json({ error: 'Zu viele Anmeldeversuche. Bitte in 15 Minuten erneut versuchen.' });
  }

  const username = typeof request.body?.username === 'string' ? request.body.username : '';
  const password = typeof request.body?.password === 'string' ? request.body.password : '';
  if (!safeEqual(username, managerUsername) || !safeEqual(password, managerPassword)) {
    recordLoginFailure(request.ip);
    return response.status(401).json({ error: 'Benutzername oder Passwort ist nicht korrekt.' });
  }

  loginAttempts.delete(request.ip);
  const expiresAt = Date.now() + sessionDurationSeconds * 1000;
  setSessionCookie(response, signSession({ username, exp: expiresAt }));
  response.json({ authenticated: true, username });
});

app.post('/api/auth/logout', (_request, response) => {
  response.setHeader('Set-Cookie', `${sessionCookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
  response.status(204).end();
});

app.get('/api/vehicles', async (request, response, next) => {
  try {
    const hasWindow = Boolean(request.query.start_at || request.query.end_at);
    const window = parseWindow(request.query.start_at, request.query.end_at);
    if (hasWindow && !window) {
      return response.status(400).json({ error: 'Bitte einen gültigen Zeitraum angeben.' });
    }

    const { rows } = await pool.query(
      `SELECT v.id, v.call_sign, v.name, v.category, v.model, v.license_plate,
              NOT EXISTS (
                SELECT 1 FROM bookings b
                WHERE b.vehicle_id = v.id
                  AND b.status = 'approved'
                  AND tstzrange(b.start_at, b.end_at, '[)')
                      && tstzrange($1::timestamptz, $2::timestamptz, '[)')
              ) AS available
       FROM vehicles v
       WHERE v.active = TRUE
       ORDER BY v.sort_order, v.name`,
      [window?.start ?? null, window?.end ?? null],
    );

    response.json(rows);
  } catch (error) {
    next(error);
  }
});

app.get('/api/bookings', async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT b.id, b.vehicle_id, b.requested_by, b.purpose, b.start_at, b.end_at,
              b.status, v.call_sign, v.name AS vehicle_name, v.category
       FROM bookings b
       JOIN vehicles v ON v.id = b.vehicle_id
      WHERE b.status = 'approved' AND b.end_at > NOW()
       ORDER BY b.start_at
       LIMIT 40`,
    );
    response.json(rows);
  } catch (error) {
    next(error);
  }
});

app.post('/api/bookings', async (request, response, next) => {
  const { vehicle_id: vehicleId, requested_by: requestedBy, purpose, start_at: startValue, end_at: endValue } = request.body ?? {};
  const window = parseWindow(startValue, endValue);

  if (!Number.isInteger(Number(vehicleId)) || Number(vehicleId) < 1) {
    return response.status(400).json({ error: 'Bitte ein Fahrzeug auswählen.' });
  }
  if (typeof requestedBy !== 'string' || !requestedBy.trim() || requestedBy.trim().length > 100) {
    return response.status(400).json({ error: 'Bitte einen Namen angeben (maximal 100 Zeichen).' });
  }
  if (typeof purpose !== 'string' || !purpose.trim() || purpose.trim().length > 240) {
    return response.status(400).json({ error: 'Bitte den Einsatzzweck angeben (maximal 240 Zeichen).' });
  }
  if (!window) {
    return response.status(400).json({ error: 'Bitte einen gültigen Buchungszeitraum angeben.' });
  }
  if (window.start <= new Date()) {
    return response.status(400).json({ error: 'Der Buchungsbeginn muss in der Zukunft liegen.' });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO bookings (vehicle_id, requested_by, purpose, start_at, end_at, status)
       VALUES ($1, $2, $3, $4, $5, 'requested')
       RETURNING id, vehicle_id, requested_by, purpose, start_at, end_at, status`,
      [Number(vehicleId), requestedBy.trim(), purpose.trim(), window.start, window.end],
    );
    response.status(201).json(rows[0]);
  } catch (error) {
    if (error.code === '23503') {
      return response.status(400).json({ error: 'Das ausgewählte Fahrzeug ist nicht verfügbar.' });
    }
    next(error);
  }
});

app.get('/api/manager/bookings', requireManager, async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT b.id, b.vehicle_id, b.requested_by, b.purpose, b.start_at, b.end_at,
              b.status, b.created_at, v.call_sign, v.name AS vehicle_name,
              v.category, v.license_plate
       FROM bookings b
       JOIN vehicles v ON v.id = b.vehicle_id
       WHERE b.status IN ('requested', 'approved') AND b.end_at > NOW()
       ORDER BY CASE b.status WHEN 'requested' THEN 0 ELSE 1 END, b.start_at
       LIMIT 100`,
    );
    response.json(rows);
  } catch (error) {
    next(error);
  }
});

app.patch('/api/manager/bookings/:id', requireManager, async (request, response, next) => {
  const bookingId = Number(request.params.id);
  const { status } = request.body ?? {};
  if (!Number.isInteger(bookingId) || bookingId < 1 || !['approved', 'rejected'].includes(status)) {
    return response.status(400).json({ error: 'Ungültige Entscheidung.' });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE bookings
       SET status = $2, reviewed_by = $3, reviewed_at = NOW()
       WHERE id = $1 AND status = 'requested'
       RETURNING id, status`,
      [bookingId, status, request.manager.username],
    );
    if (!rows.length) {
      return response.status(409).json({ error: 'Diese Anfrage wurde bereits bearbeitet oder existiert nicht mehr.' });
    }
    response.json(rows[0]);
  } catch (error) {
    if (error.code === '23P01') {
      return response.status(409).json({ error: 'Das Fahrzeug ist inzwischen im angefragten Zeitraum anderweitig genehmigt.' });
    }
    next(error);
  }
});

app.delete('/api/bookings/:id', requireManager, async (request, response, next) => {
  const bookingId = Number(request.params.id);
  if (!Number.isInteger(bookingId) || bookingId < 1) {
    return response.status(400).json({ error: 'Ungültige Buchungsnummer.' });
  }

  try {
    const { rowCount } = await pool.query(
      `UPDATE bookings SET status = 'cancelled'
      WHERE id = $1 AND status IN ('approved', 'requested')`,
      [bookingId],
    );
    if (!rowCount) return response.status(404).json({ error: 'Buchung nicht gefunden.' });
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'API-Endpunkt nicht gefunden.' });
});

app.use((error, _request, response, _next) => {
  console.error(error);
  response.status(500).json({ error: 'Interner Fehler. Bitte später erneut versuchen.' });
});

async function start() {
  const migration = await readFile(new URL('./db/migrate-approval.sql', import.meta.url), 'utf8');
  await pool.query(migration);
  if (!managerPassword) console.warn('Manager-Zugang fehlt: MANAGER_PASSWORD ist nicht gesetzt.');
  app.listen(port, '0.0.0.0', () => {
    console.log(`Fahrzeugbuchung läuft auf Port ${port}`);
  });
}

start().catch((error) => {
  console.error('Datenbankmigration fehlgeschlagen:', error);
  process.exitCode = 1;
});