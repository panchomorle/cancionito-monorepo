/**
 * Configuración centralizada del microservicio.
 * Lee variables de entorno con valores por defecto sensatos para Docker Compose.
 */

export const config = {
  /** Puerto del servidor Express */
  port: parseInt(process.env.PORT || '3000', 10),

  /** URL del webhook de n8n para reenviar mensajes entrantes */
  n8nWebhookUrl: process.env.N8N_WEBHOOK_URL || 'http://n8n:5678/webhook/whatsapp-in',

  /** Directorio donde Baileys persiste la sesión (montable como volumen Docker) */
  authDir: process.env.AUTH_DIR || './auth_info',

  /** Nivel de log para Pino */
  logLevel: process.env.LOG_LEVEL || 'info',
};
