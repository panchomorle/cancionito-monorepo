FROM node:20-alpine

WORKDIR /app

# Copiar archivos de dependencias primero (cache de Docker layers)
COPY package.json package-lock.json* ./

# Instalar solo dependencias de producción
RUN npm ci --omit=dev

# Copiar código fuente
COPY src/ ./src/

# El directorio auth_info se monta como volumen externo
VOLUME ["/app/auth_info"]

EXPOSE 3000

CMD ["node", "src/index.js"]
