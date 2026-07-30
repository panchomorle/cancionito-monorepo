import makeWASocket, {
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  DisconnectReason,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import QRCode from 'qrcode';
import { config } from './config.js';

const logger = pino({
  level: config.logLevel,
  transport: {
    target: 'pino-pretty',
    options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
  },
});

/** @type {ReturnType<typeof makeWASocket> | null} */
let sock = null;

/** @type {string | null} */
let latestQR = null;

/** Retorna la instancia activa del socket de Baileys */
export function getSock() {
  return sock;
}

/** Retorna el ultimo codigo QR recibido (o null si ya esta conectado) */
export function getLatestQR() {
  return latestQR;
}

/**
 * Inicia la conexion con WhatsApp y configura todos los event listeners.
 * Se auto-reconecta en caso de desconexion (excepto logout explicito).
 */
export async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
  const { version, isLatest } = await fetchLatestBaileysVersion();
  logger.info({ version: version.join('.'), isLatest }, '[WA] Usando version de WhatsApp Web');

  sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }), // Silenciar logs internos de Baileys
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })),
    },
    printQRInTerminal: false,
    generateHighQualityLinkPreview: false,
    markOnlineOnConnect: false,
  });

  // --- Persistir credenciales -----------------------------------------
  sock.ev.on('creds.update', saveCreds);

  // --- Manejo de conexion y reconexion --------------------------------
  let reconnectAttempts = 0;

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      latestQR = qr;
      logger.info('[QR] Escanea el codigo QR con WhatsApp para vincular este dispositivo');
      logger.info(`[QR WEB] O abre http://localhost:${config.port}/qr en tu navegador para ver el QR visualmente`);
      try {
        const qrSmall = await QRCode.toString(qr, { type: 'terminal', small: true, margin: 1 });
        console.log(qrSmall);
      } catch (err) {
        logger.error({ err: err.message }, '[QR ERROR] No se pudo generar el QR en consola');
      }
    }

    if (connection === 'open') {
      latestQR = null;
      reconnectAttempts = 0;
      logger.info('[OK] Conectado a WhatsApp exitosamente');
    }

    if (connection === 'close') {
      const statusCode = /** @type {Boom} */ (lastDisconnect?.error)?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

      logger.warn(
        { statusCode, shouldReconnect },
        '[CLOSED] Conexion con WhatsApp cerrada'
      );

      if (shouldReconnect) {
        // Reconexion con backoff lineal (3s, 6s, 9s... hasta 60s max)
        reconnectAttempts++;
        const delay = Math.min(reconnectAttempts * 3000, 60000);
        logger.info(`[RECONNECT] Reconectando en ${delay / 1000}s (intento #${reconnectAttempts})...`);
        setTimeout(() => connectToWhatsApp(), delay);
      } else {
        logger.error('[LOGOUT] Sesion cerrada (loggedOut). Elimina la carpeta auth_info/ y reinicia para vincular de nuevo.');
      }
    }
  });

  // --- Mensajes entrantes -> reenviar a n8n ---------------------------
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    // Solo procesar notificaciones de mensajes nuevos
    if (type !== 'notify') return;

    for (const msg of messages) {
      // Ignorar mensajes propios y de status/broadcast
      if (msg.key.fromMe) continue;
      if (msg.key.remoteJid === 'status@broadcast') continue;

      const senderJid = msg.key.remoteJid;
      const pushName = msg.pushName || '';
      const messageText =
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        '';
      const messageType = Object.keys(msg.message || {})[0] || 'unknown';

      logger.info(
        { from: senderJid, name: pushName, type: messageType },
        `[MSG IN] "${messageText.substring(0, 80)}"`
      );

      // Reenviar a n8n (aislado para no afectar el socket)
      await forwardToN8n({
        jid: senderJid,
        pushName,
        messageText,
        messageType,
        timestamp: msg.messageTimestamp,
        messageId: msg.key.id,
      });
    }
  });

  return sock;
}

/**
 * Reenvia un mensaje entrante al webhook de n8n.
 * Aislado con try/catch para que fallos en n8n no afecten a Baileys.
 */
async function forwardToN8n(payload) {
  try {
    const response = await fetch(config.n8nWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000), // Timeout de 10s
    });

    if (!response.ok) {
      logger.warn(
        { status: response.status, statusText: response.statusText },
        '[N8N WARN] n8n respondio con error'
      );
    } else {
      logger.debug({ jid: payload.jid }, '[N8N OK] Mensaje reenviado a n8n exitosamente');
    }
  } catch (error) {
    logger.error(
      { error: error.message, webhookUrl: config.n8nWebhookUrl },
      '[N8N ERROR] Error al reenviar mensaje a n8n (el socket de WhatsApp NO se vio afectado)'
    );
  }
}
