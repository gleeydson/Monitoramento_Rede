# Dockerfile para Monitoramento de IP Profissional
FROM node:18-alpine

# Instalar utilitários necessários
RUN apk add --no-cache \
    iputils-ping \
    curl \
    tzdata

# Definir timezone
ENV TZ=America/Sao_Paulo

# Criar diretório da aplicação
WORKDIR /app

# Copiar package.json (se existir) e arquivos da aplicação
COPY package*.json ./
COPY server.js ./
COPY public/ ./public/

# Instalar dependências (se houver package.json)
RUN if [ -f package.json ]; then npm install --production; fi

# Criar usuário não-root para segurança
RUN addgroup -g 1001 -S appgroup && \
    adduser -S appuser -u 1001 -G appgroup

# Criar diretórios de dados e dar permissões
RUN mkdir -p /app/data/backups && \
    chown -R appuser:appgroup /app

# Mudar para usuário não-root
USER appuser

# Expor porta
EXPOSE 3000

# Configurar variáveis de ambiente padrão
ENV NODE_ENV=production
ENV PORT=3000
ENV LOSS_THRESHOLD=5
ENV PING_INTERVAL_MS=1000
ENV MAX_MONITORS=50
ENV BACKUP_INTERVAL_HOURS=6

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -f http://localhost:${PORT}/status || exit 1

# Volume para dados persistentes
VOLUME ["/app/data"]

# Comando para iniciar a aplicação
CMD ["node", "server.js"]