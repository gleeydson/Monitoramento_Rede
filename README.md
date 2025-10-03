# 🌐 Monitoramento de IP Profissional Multi-Probe

Sistema completo de monitoramento híbrido com **Agent Local** para IPs internos, interface moderna, notificações em tempo real e muito mais!

## ✨ Funcionalidades

### 📊 **Monitoramento Híbrido**
- 🏠 **IPs Internos**: Via Agent Local (192.168.x.x, 10.x.x.x)
- 🌐 **IPs Públicos**: Via Servidor Central (8.8.8.8, google.com)
- 🔌 **Múltiplos Tipos**: ICMP Ping, TCP Port, HTTP Status
- ⏱️ Medição precisa de tempo de resposta (ping em ms)
- 📈 Estatísticas de uptime em tempo real com anti-flap
- 📉 Histórico visual de 24 horas
- 🎯 Grupos/categorias de IPs organizados
- ⚡ Atualização em tempo real via Server-Sent Events

### 🎨 **Interface Moderna**
- 🌙☀️ Tema claro/escuro com toggle
- 📱 Totalmente responsivo (mobile-first)
- 🔍 Filtros avançados e busca por IP
- 📑 Ordenação por colunas clicáveis
- 🎵 Sons personalizados para alertas

### 🔔 **Notificações & Alertas**
- 🔔 Notificações nativas do navegador
- 🔊 Alertas sonoros diferenciados
- 📋 Log completo de eventos
- 📧 Exportação de relatórios (CSV/JSON)

### ⚙️ **Configuração & Gerenciamento**
- 📡 **Agent Local**: Monitoramento de rede interna
- 🔄 Controle de intervalo de atualização
- 💾 Backup automático de dados
- 🛡️ Limite configurável de monitores + anti-flap
- 🐳 Containerização com Docker
- 🔧 API REST completa com multi-probe

## 🚀 Instalação Rápida

### 1. Servidor Central
```bash
# Clone o repositório
git clone <seu-repo>
cd MonitoramentoWeb

# Instale dependências (se houver)
npm install

# Inicie o servidor
node server.js
```

### 2. Agent Local (para IPs internos)
```bash
# Windows
start-agent.bat

# Linux/Mac
./start-agent.sh

# Ou manualmente
curl http://localhost:3000/agent/download -o agent.js
node agent.js
```

### Via Docker 🐳
```bash
# Servidor apenas
docker-compose up -d

# Servidor + Agent local
docker build -t monitor-ip .
docker run -p 3000:3000 -v ./data:/app/data monitor-ip

# Agent em container separado
docker run --network host -e SERVER_URL=http://host.docker.internal:3000 monitor-ip node agent.js
```

## 🔧 Configuração

### Variáveis de Ambiente
```bash
PORT=3000                    # Porta do servidor
LOSS_THRESHOLD=5             # Perdas consecutivas para alerta
PING_INTERVAL_MS=1000        # Intervalo entre pings (ms)
MAX_MONITORS=50              # Máximo de monitores simultâneos
BACKUP_INTERVAL_HOURS=6      # Intervalo de backup automático
```

### Exemplo de .env
```bash
PORT=3000
LOSS_THRESHOLD=3
PING_INTERVAL_MS=2000
MAX_MONITORS=100
BACKUP_INTERVAL_HOURS=12
```

## 📡 API Endpoints

### Monitoramento
- `POST /monitor` - Adicionar IP ao monitoramento
- `POST /stop` - Parar monitoramento de IP
- `GET /status` - Status de todos os monitores
- `GET /events` - Stream SSE de eventos

### Dados
- `GET /logs` - Eventos recentes
- `GET /stats` - Estatísticas gerais
- `POST /backup` - Backup manual
- `DELETE /events` - Limpar eventos

### Exemplo de Uso da API
```javascript
// Adicionar IP
fetch('/monitor', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ ip: '8.8.8.8', group: 'dns' })
});

// Obter estatísticas
const stats = await fetch('/stats').then(r => r.json());
console.log(stats);
/*
{
  "total": 10,
  "online": 9,
  "offline": 1,
  "avgUptime": "98.5",
  "groups": ["dns", "servers", "external"],
  "totalPings": 15420,
  "successfulPings": 15200
}
*/
```

## 🎯 Grupos de Monitoramento

Organize seus IPs em categorias:

- **🌐 DNS**: Servidores DNS (8.8.8.8, 1.1.1.1)
- **💻 Servidores**: Seus servidores de produção
- **🌍 Externos**: Sites e serviços externos
- **⚙️ Personalizado**: Categoria customizada

## 📊 Recursos da Interface

### Dashboard Principal
- Lista de monitores com status visual
- Gráficos de histórico em tempo real
- Estatísticas de uptime coloridas
- Controles de filtro e busca

### Notificações
- 🔔 Solicite permissão para notificações
- 🔊 Ative/desative sons de alerta
- 📱 Notificações persistem mesmo com aba fechada

### Exportação
- 📄 **CSV**: Para planilhas e relatórios
- 📋 **JSON**: Para integração com outros sistemas
- 📅 Dados incluem timestamp e histórico completo

## 🔒 Segurança

- 🛡️ Execução em usuário não-root no Docker
- 🔐 Sanitização de inputs
- 🚫 Rate limiting automático
- 📝 Logs detalhados de segurança

## 🐛 Troubleshooting

### Ping não funciona no Docker?
```bash
# Adicione ao Dockerfile
RUN apk add --no-cache iputils-ping
```

### Notificações não aparecem?
1. Verifique se o navegador permite notificações
2. Clique no botão 🔔 para solicitar permissão
3. Verifique as configurações do navegador

### Performance lenta?
- Aumente o `PING_INTERVAL_MS`
- Reduza o `MAX_MONITORS`
- Use SSD para armazenamento

## 📈 Monitoramento de Sistema

### Health Checks
```bash
# Verificar saúde da aplicação
curl http://localhost:3000/status

# Verificar estatísticas
curl http://localhost:3000/stats
```

### Logs
```bash
# Ver logs do Docker
docker logs monitoramento-ip -f

# Logs de eventos
tail -f data/events.log
```

## 🤝 Contribuição

1. Fork o projeto
2. Crie uma branch para sua feature
3. Commit suas mudanças
4. Push para a branch
5. Abra um Pull Request

## 📝 Licença

MIT License - veja [LICENSE](LICENSE) para detalhes.

## 🆘 Suporte

- 📧 Email: seu-email@exemplo.com
- 🐛 Issues: [GitHub Issues](link-para-issues)
- 📖 Wiki: [Documentação Completa](link-para-wiki)

---

**🎉 Feito com ❤️ para facilitar o monitoramento de rede!**

*Sistema de monitoramento profissional, simples de usar e poderoso em recursos.*