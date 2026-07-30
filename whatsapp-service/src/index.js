import { connectToWhatsApp } from './whatsapp.js';
import { startServer } from './server.js';

/**
 * Entry point del microservicio whatsapp-service.
 * 1. Inicia la conexion con WhatsApp (Baileys)
 * 2. Levanta el servidor Express para recibir peticiones de n8n
 */
async function main() {
  console.log('---------------------------------------------');
  console.log('  whatsapp-service -- Iniciando...');
  console.log('---------------------------------------------');

  // Iniciar conexion con WhatsApp
  await connectToWhatsApp();

  // Levantar servidor Express
  startServer();
}

main().catch((error) => {
  console.error('[FATAL] Error fatal al iniciar el servicio:', error);
  process.exit(1);
});
