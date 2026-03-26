/**
 * Product Traceability System - Backend Server (robusto)
 *
 * - KeepAlive y timeouts en PG
 * - Reintentos ante errores transitorios
 * - Manejo de errores del pool
 * - Cierre limpio del pool
 */

require('dotenv').config();

const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.static(path.join(__dirname)));

// ---------- Config de Postgres (más robusta)
const useSSL =
  (process.env.PGSSLMODE && process.env.PGSSLMODE.toLowerCase() === 'require') ||
  false;

const pool = new Pool({
  user: process.env.DB_USER || 'postgres',
  host: process.env.DB_HOST || 'localhost',
  database: process.env.DB_NAME || 'traceability',
  password: process.env.DB_PASSWORD || 'password',
  port: Number(process.env.DB_PORT || 5432),

  // Ajustes de robustez
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  connectionTimeoutMillis: 5000, // tiempo para establecer conexión
  idleTimeoutMillis: 30000,      // cuánto tiempo una conexión puede quedar ociosa en el pool
  max: Number(process.env.DB_POOL_MAX || 10),

  // Si necesitas SSL (por ej. cloud DB)
  ssl: useSSL ? { rejectUnauthorized: false } : false
});

// Log de errores del pool (muy útil para diagnosticar)
pool.on('error', (err) => {
  console.error('PG pool error (cliente liberado con error):', err);
});

// ---------- Helper: detectar errores transitorios
function esTransitorio(err) {
  const msg = (err && err.message) ? err.message : '';
  return /terminated unexpectedly|ECONNRESET|timeout|Connection terminated|socket hang up|closed/i.test(msg);
}

// ---------- Helper: query con reintentos exponenciales
async function queryConReintentos(text, params = [], intentos = 3) {
  let espera = 300; // ms
  for (let i = 0; i < intentos; i++) {
    try {
      // Puedes establecer un timeout de query por operación si lo deseas:
      // const client = await pool.connect();
      // try {
      //   await client.query('SET LOCAL statement_timeout = 15000'); // 15s
      //   return await client.query(text, params);
      // } finally {
      //   client.release();
      // }
      return await pool.query(text, params);
    } catch (err) {
      if (i === intentos - 1 || !esTransitorio(err)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, espera));
      espera *= 2; // backoff exponencial
    }
  }
}

// ---------- Healthcheck simple
app.get('/health', async (_req, res) => {
  try {
    await queryConReintentos('SELECT 1');
    res.json({ ok: true });
  } catch (e) {
    console.error('Healthcheck failed:', e);
    res.status(503).json({ ok: false, error: e.message || 'DB error' });
  }
});

// ---------- API: por código (JSN o GOK)
app.get('/api/traceability', async (req, res) => {
  try {
    const { code } = req.query;
    if (!code) {
      return res.status(400).json({ error: 'Missing required parameter: code' });
    }
    const result = await queryConReintentos(
      'SELECT get_full_traceability($1) AS data',
      [code]
    );
    res.json(result.rows[0]?.data ?? null);
  } catch (error) {
    console.error('Database error:', error);
    if ((error.message || '').includes('No part found with JSN or GOK')) {
      return res.status(404).json({ error: error.message });
    }
    res.status(500).json({ error: 'An error occurred while fetching traceability data' });
  }
});

// ---------- API: por fecha y hora exacta (±5 min)
app.get('/api/traceability/searchByDateTime', async (req, res) => {
  try {
    const { datetime } = req.query;
    if (!datetime) {
      return res.status(400).json({ error: 'Missing required parameter: datetime' });
    }

    const result = await queryConReintentos(
      `
      SELECT get_full_traceability(p.jsn) AS data
      FROM part p
      WHERE p.timestamp BETWEEN $1::timestamptz - INTERVAL '5 minutes'
                        AND   $1::timestamptz + INTERVAL '5 minutes'
      `,
      [datetime]
    );

    const dataArray = result.rows.map(r => r.data);
    if (dataArray.length === 0) {
      return res.status(404).json({ error: 'No records found for the selected date and time.' });
    }
    res.json(dataArray);
  } catch (error) {
    console.error('Database error:', error);
    res.status(500).json({ error: 'An error occurred while searching by date and time.' });
  }
});

// ---------- API: por rango de fecha/hora
app.get('/api/traceability/searchByDateRange', async (req, res) => {
  try {
    const { start, end } = req.query;
    if (!start || !end) {
      return res.status(400).json({ error: 'Missing start or end datetime.' });
    }

    const result = await queryConReintentos(
      `
      SELECT get_full_traceability(p.jsn) AS data
      FROM part p
      WHERE p.timestamp BETWEEN $1::timestamptz AND $2::timestamptz
      `,
      [start, end]
    );

    const dataArray = result.rows.map(r => r.data);
    if (dataArray.length === 0) {
      return res.status(404).json({ error: 'No records found in that date/time range.' });
    }

    res.json(dataArray);
  } catch (error) {
    console.error('Database error:', error);
    res.status(500).json({ error: 'An error occurred while searching by date/time range.' });
  }
});
// --- DEV: Live Reload con SSE ---
if (process.env.NODE_ENV !== 'production') {
  const chokidar = require('chokidar');
  const devClients = new Set();

  app.get('/dev/reload', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.(); // si está disponible
    devClients.add(res);
    req.on('close', () => devClients.delete(res));
  });

  const watcher = chokidar.watch(['index.html', 'styles.css', 'script.js'], {
    ignoreInitial: true,
  });

  watcher.on('change', (changedPath) => {
    const payload = `data: ${JSON.stringify({ path: changedPath, ts: Date.now() })}\n\n`;
    for (const res of devClients) res.write(payload);
    console.log('[DEV] change detected ->', changedPath);
  });
}

// ---------- Catch-all: servir index.html
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ---------- Arranque del servidor HTTP
const server = app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});

// (Opcional) Ajustes de keep-alive del HTTP server para entornos con proxies
// server.keepAliveTimeout = 65000;
// server.headersTimeout = 70000;

// ---------- Cierre limpio
function shutdown(signal) {
  console.log(`\n${signal} recibido. Cerrando servidor y conexiones DB...`);
  server.close(() => {
    pool.end(() => {
      console.log('Pool de Postgres cerrado. Bye!');
      process.exit(0);
    });
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
