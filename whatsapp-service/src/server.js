import express from 'express';
import pino from 'pino';
import QRCode from 'qrcode';
import { config } from './config.js';
import { getSock, getLatestQR } from './whatsapp.js';

const logger = pino({
  level: config.logLevel,
  transport: {
    target: 'pino-pretty',
    options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
  },
});

const app = express();
app.use(express.json());

// --- Health Check ---------------------------------------------------
app.get('/health', (_req, res) => {
  const sock = getSock();
  const connected = sock?.user ? true : false;
  res.json({
    status: connected ? 'connected' : 'disconnected',
    user: sock?.user || null,
    uptime: process.uptime(),
  });
});

// --- Visual QR Code Web Interface -----------------------------------
app.get('/qr', async (_req, res) => {
  const qr = getLatestQR();
  const sock = getSock();

  if (sock?.user) {
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"><title>WhatsApp Service</title></head>
      <body style="display:flex;justify-content:center;align-items:center;height:100vh;background:#111;color:#4f4;font-family:sans-serif;text-align:center;">
        <div>
          <h2>Connected to WhatsApp!</h2>
          <p style="color:#aaa;">User JID: ${sock.user.id}</p>
        </div>
      </body>
      </html>
    `);
  }

  if (!qr) {
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>WhatsApp QR</title></head>
      <body style="display:flex;justify-content:center;align-items:center;height:100vh;background:#111;color:#fff;font-family:sans-serif;text-align:center;">
        <div>
          <h2>Generando codigo QR...</h2>
          <p style="color:#888;">La pagina se recargara automaticamente en 3 segundos.</p>
        </div>
      </body>
      </html>
    `);
  }

  try {
    const qrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 320 });
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"><meta http-equiv="refresh" content="20"><title>WhatsApp QR</title></head>
      <body style="display:flex;justify-content:center;align-items:center;height:100vh;background:#111;color:#fff;font-family:sans-serif;text-align:center;">
        <div>
          <h2 style="margin-bottom:8px;">Escanea el codigo QR con WhatsApp</h2>
          <p style="color:#aaa;margin-top:0;margin-bottom:20px;">Abre WhatsApp > Dispositivos vinculados > Vincular un dispositivo</p>
          <img src="${qrDataUrl}" style="border:12px solid white;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,0.5);"/>
          <p style="color:#666;font-size:12px;margin-top:16px;">Se auto-recarga cada 20 segundos.</p>
        </div>
      </body>
      </html>
    `);
  } catch (err) {
    return res.status(500).send('Error al generar la imagen del QR.');
  }
});

// --- Enviar Mensaje (texto y/o imagen) ------------------------------
app.post('/send-message', async (req, res) => {
  const { jid, message, imageUrl, caption } = req.body;

  // Validaciones
  if (!jid) {
    return res.status(400).json({ error: 'El campo "jid" es requerido' });
  }
  if (!message && !imageUrl) {
    return res
      .status(400)
      .json({ error: 'Debe enviar al menos "message" o "imageUrl"' });
  }

  const sock = getSock();
  if (!sock?.user) {
    return res
      .status(503)
      .json({ error: 'WhatsApp no esta conectado. Espera a que se vincule el dispositivo.' });
  }

  // Normalizar JID: si no tiene @, agregar @s.whatsapp.net
  const normalizedJid = jid.includes('@') ? jid : `${jid}@s.whatsapp.net`;

  try {
    let result;

    if (imageUrl) {
      // Enviar imagen (con caption opcional)
      // Si no viene caption explicito, usar message como caption
      const imageCaption = caption || message || undefined;

      logger.info(
        { to: normalizedJid, imageUrl, caption: imageCaption },
        '[MSG OUT] Enviando imagen...'
      );

      result = await sock.sendMessage(normalizedJid, {
        image: { url: imageUrl },
        caption: imageCaption,
      });
    } else {
      // Enviar texto plano
      logger.info(
        { to: normalizedJid, text: message.substring(0, 80) },
        '[MSG OUT] Enviando mensaje de texto...'
      );

      result = await sock.sendMessage(normalizedJid, { text: message });
    }

    logger.info({ to: normalizedJid, messageId: result?.key?.id }, '[OK] Mensaje enviado');

    return res.json({
      success: true,
      messageId: result?.key?.id,
    });
  } catch (error) {
    logger.error(
      { error: error.message, to: normalizedJid },
      '[ERROR] Error al enviar mensaje'
    );

    return res.status(500).json({
      error: 'Error al enviar el mensaje',
      details: error.message,
    });
  }
});

/**
 * Inicia el servidor Express en el puerto configurado.
 */
export function startServer() {
  // --- Manejo global de errores (ej: JSON malformado) ---------------
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'JSON malformado en el body' });
    }
    logger.error({ error: err.message }, '[ERROR] Error interno del servidor');
    return res.status(500).json({ error: 'Error interno del servidor' });
  });

  app.listen(config.port, () => {
    logger.info(`[SERVER] Servidor Express escuchando en http://0.0.0.0:${config.port}`);
    logger.info(`[SERVER] Endpoints disponibles:`);
    logger.info(`[SERVER]   GET  /health        -- Estado de conexion`);
    logger.info(`[SERVER]   GET  /qr            -- Ver QR en el navegador`);
    logger.info(`[SERVER]   POST /send-message  -- Enviar mensaje (texto/imagen)`);
  });
}
