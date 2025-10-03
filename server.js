const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const { spawn } = require('child_process');
const crypto = require('crypto');

// Configurações
const PORT = process.env.PORT || 3000;
const LOSS_THRESHOLD = parseInt(process.env.LOSS_THRESHOLD || '5', 10); // perdas consecutivas para alertar
const PING_INTERVAL_MS = parseInt(process.env.PING_INTERVAL_MS || '1000', 10);
const MAX_MONITORS = parseInt(process.env.MAX_MONITORS || '50', 10);
const BACKUP_INTERVAL_HOURS = parseInt(process.env.BACKUP_INTERVAL_HOURS || '6', 10);
const DATA_DIR = path.join(__dirname, 'data');
const EVENTS_LOG = path.join(DATA_DIR, 'events.log');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const MONITORS_BACKUP = path.join(BACKUP_DIR, 'monitors.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

// Utilidades
function nowBr() {
  const now = new Date();
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = String(now.getFullYear()).slice(-2);
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
}

// Detecção de IPs privados (RFC 1918 + localhost + APIPA)
function isPrivateIP(ip) {
  const privateRanges = [
    /^192\.168\./,                    // 192.168.0.0/16 - Rede privada
    /^10\./,                          // 10.0.0.0/8 - Rede privada
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./,// 172.16.0.0/12 - Rede privada
    /^127\./,                         // 127.0.0.0/8 - Localhost
    /^169\.254\./,                    // 169.254.0.0/16 - APIPA (link-local)
    /^0\./,                           // 0.0.0.0/8 - "This network"
    /^::1$/,                          // IPv6 localhost
    /^fc00:/,                         // IPv6 unique local
    /^fd00:/,                         // IPv6 unique local
    /^fe80:/                          // IPv6 link-local
    // NOTA: 100.64.0.0/10 (Carrier-Grade NAT) NÃO é incluído
    // porque é usado por provedores, não redes locais
  ];

  return privateRanges.some(regex => regex.test(ip));
}

function validateIP(ip) {
  // Verificar formato básico
  const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
  const domainRegex = /^([a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?$/;

  if (!ipv4Regex.test(ip) && !domainRegex.test(ip)) {
    return {
      valid: false,
      error: '❌ Formato inválido',
      suggestion: 'Use formato: 8.8.8.8 ou google.com'
    };
  }

  // Verificar se é IP privado
  if (ipv4Regex.test(ip) && isPrivateIP(ip)) {
    return {
      valid: false,
      error: '🏠 IP Privado Detectado!',
      suggestion: 'IPs internos (192.168.x.x, 10.x.x.x, 172.x.x.x) precisam do Agent Local',
      needsAgent: true,
      downloadUrl: '/agent/download'
    };
  }

  return { valid: true };
}

function appendEventLog(event) {
  const line = JSON.stringify(event) + '\n';
  fs.appendFile(EVENTS_LOG, line, (err) => {
    if (err) console.error('Erro ao gravar log:', err);
  });
}

// Backup automático dos monitores
function backupMonitors() {
  const data = {
    timestamp: nowBr(),
    monitors: manager.list()
  };
  const filename = `monitors-${new Date().toISOString().split('T')[0]}.json`;
  const filepath = path.join(BACKUP_DIR, filename);

  fs.writeFile(filepath, JSON.stringify(data, null, 2), (err) => {
    if (err) {
      console.error('Erro ao fazer backup:', err);
    } else {
      console.log('Backup salvo:', filename);
    }
  });

  // Limpar backups antigos (manter apenas 30 dias)
  fs.readdir(BACKUP_DIR, (err, files) => {
    if (err) return;
    const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);
    files.forEach(file => {
      const filepath = path.join(BACKUP_DIR, file);
      fs.stat(filepath, (err, stats) => {
        if (!err && stats.mtime.getTime() < thirtyDaysAgo) {
          fs.unlink(filepath, () => {});
        }
      });
    });
  });
}

// Gerenciador de clientes SSE
const sseClients = new Set();
function sseBroadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    res.write(payload);
  }
}

// Gerenciador de Probes
class ProbeManager {
  constructor() {
    this.probes = new Map(); // probeId -> ProbeConnection
    this.assignments = new Map(); // ip -> probeId
    this.wsClients = new Map(); // probeId -> WebSocket
  }

  registerProbe(probeId, ws, metadata = {}) {
    console.log(`🔗 Probe conectado: ${probeId}`);

    this.probes.set(probeId, {
      id: probeId,
      ws,
      lastSeen: Date.now(),
      targets: new Set(),
      metadata: {
        hostname: metadata.hostname || 'unknown',
        platform: metadata.platform || 'unknown',
        version: metadata.version || '1.0.0',
        location: metadata.location || 'unknown'
      },
      stats: {
        totalPings: 0,
        successfulPings: 0,
        avgLatency: 0,
        connectedAt: nowBr()
      }
    });

    this.wsClients.set(probeId, ws);

    // Configurar handlers
    ws.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString());
        this.handleProbeMessage(probeId, message);
      } catch (err) {
        console.error(`Erro ao processar mensagem do probe ${probeId}:`, err);
      }
    });

    ws.on('close', () => {
      console.log(`❌ Probe desconectado: ${probeId}`);
      this.unregisterProbe(probeId);
    });

    ws.on('error', (err) => {
      console.error(`Erro no probe ${probeId}:`, err);
    });

    // Enviar configuração inicial
    this.syncTargetsToProbe(probeId);

    // Notificar clientes web
    sseBroadcast('probe_connected', {
      probeId,
      metadata: this.probes.get(probeId).metadata
    });
  }

  unregisterProbe(probeId) {
    const probe = this.probes.get(probeId);
    if (probe) {
      // Marcar targets deste probe como offline
      for (const ip of probe.targets) {
        const monitor = monitors.get(ip);
        if (monitor && monitor.source === probeId) {
          monitor.markProbeOffline();
        }
      }
    }

    this.probes.delete(probeId);
    this.wsClients.delete(probeId);

    sseBroadcast('probe_disconnected', { probeId });
  }

  handleProbeMessage(probeId, message) {
    const probe = this.probes.get(probeId);
    if (!probe) return;

    probe.lastSeen = Date.now();

    switch (message.type) {
      case 'heartbeat':
        probe.stats = { ...probe.stats, ...message.stats };
        break;

      case 'ping_result':
        this.handlePingResult(probeId, message);
        break;

      case 'error':
        console.error(`Erro do probe ${probeId}:`, message.error);
        break;

      default:
        console.warn(`Tipo de mensagem desconhecido do probe ${probeId}:`, message.type);
    }
  }

  handlePingResult(probeId, result) {
    const monitor = monitors.get(result.ip);
    if (monitor && monitor.source === probeId) {
      monitor.updateFromProbe(result);

      // Broadcast atualização
      sseBroadcast('status', monitor.snapshot());

      // Verificar eventos
      if (monitor.hasStatusChanged()) {
        const event = monitor.createEvent();
        event.source = probeId;
        sseBroadcast('event', event);
        appendEventLog(event);
      }
    }
  }

  assignTarget(ip, probeId, config) {
    if (!this.probes.has(probeId)) {
      throw new Error(`Probe ${probeId} não encontrado`);
    }

    this.assignments.set(ip, probeId);
    const probe = this.probes.get(probeId);
    probe.targets.add(ip);

    // Enviar comando para probe
    this.sendToProbe(probeId, {
      type: 'add_target',
      ip,
      config: {
        interval: PING_INTERVAL_MS,
        timeout: 5000,
        checkType: config.checkType || 'icmp',
        port: config.port,
        path: config.path,
        ...config
      }
    });
  }

  removeTarget(ip) {
    const probeId = this.assignments.get(ip);
    if (probeId) {
      const probe = this.probes.get(probeId);
      if (probe) {
        probe.targets.delete(ip);
        this.sendToProbe(probeId, {
          type: 'remove_target',
          ip
        });
      }
      this.assignments.delete(ip);
    }
  }

  sendToProbe(probeId, message) {
    const ws = this.wsClients.get(probeId);
    if (ws && ws.readyState === 1) { // OPEN
      ws.send(JSON.stringify(message));
    }
  }

  syncTargetsToProbe(probeId) {
    // Enviar targets atuais para o probe
    const probe = this.probes.get(probeId);
    if (probe) {
      for (const ip of probe.targets) {
        const monitor = monitors.get(ip);
        if (monitor) {
          this.sendToProbe(probeId, {
            type: 'add_target',
            ip,
            config: monitor.getProbeConfig()
          });
        }
      }
    }
  }

  // Método para registro via HTTP (sem WebSocket)
  registerProbeHTTP(probeId, metadata = {}) {
    console.log(`🔗 Probe registrado via HTTP: ${probeId}`);

    this.probes.set(probeId, {
      id: probeId,
      ws: null, // Sem WebSocket para agents HTTP
      lastSeen: Date.now(),
      targets: new Set(),
      metadata: {
        hostname: metadata.hostname || 'unknown',
        platform: metadata.platform || 'unknown',
        version: metadata.version || '1.0.0',
        location: metadata.location || 'unknown',
        arch: metadata.arch || 'unknown',
        nodeVersion: metadata.nodeVersion || 'unknown'
      },
      stats: {
        totalPings: 0,
        successfulPings: 0,
        avgLatency: 0,
        uptime: 0
      },
      connectedAt: nowBr()
    });
  }

  getAvailableProbes() {
    console.log(`🔍 DEBUG: Buscando probes. Total: ${this.probes.size}`);
    for (const [id] of this.probes) {
      console.log(`🔍 DEBUG: Probe encontrado: ${id}`);
    }

    const result = [];
    for (const [id, probe] of this.probes) {
      result.push({
        id,
        metadata: probe.metadata,
        stats: probe.stats,
        targets: probe.targets.size,
        lastSeen: probe.lastSeen,
        online: Date.now() - probe.lastSeen < 60000
      });
    }
    console.log(`🔍 DEBUG: Retornando ${result.length} probes`);
    return result;
  }
}

const probeManager = new ProbeManager();

// Monitor de IP
class IpMonitor {
  constructor(ip, source = 'server') {
    this.ip = ip;
    this.source = source; // 'server' ou probeId
    this.timer = null;
    this.consecutiveFailures = 0;
    this.isDown = false;
    this.lastSuccess = null;
    this.lastFailure = null;
    this.lastChange = null;
    this.startTime = nowBr();
    this.totalPings = 0;
    this.successfulPings = 0;
    this.lastResponseTime = null;
    this.avgResponseTime = null;
    this.history24h = []; // Array para guardar últimas 24h de dados
    this.group = 'default';
    this.checkType = 'icmp'; // icmp, tcp, http
    this.port = null;
    this.path = null;
    this.previousStatus = null;
    this.antiFlap = {
      enabled: true,
      threshold: 3, // 3 de 5 falhas
      window: 5,
      failures: []
    };
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), PING_INTERVAL_MS);
    // Emite status inicial
    sseBroadcast('status', this.snapshot());
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  updateFromProbe(result) {
    this.totalPings++;
    const success = result.success;

    // Anti-flap: adicionar à janela deslizante
    this.antiFlap.failures.push(!success);
    if (this.antiFlap.failures.length > this.antiFlap.window) {
      this.antiFlap.failures.shift();
    }

    // Aplicar anti-flap se habilitado
    let actualSuccess = success;
    if (this.antiFlap.enabled && this.antiFlap.failures.length === this.antiFlap.window) {
      const recentFailures = this.antiFlap.failures.filter(f => f).length;
      if (recentFailures >= this.antiFlap.threshold) {
        actualSuccess = false;
      } else if (recentFailures === 0) {
        actualSuccess = true;
      }
      // Caso contrário, manter status anterior
    }

    // Adicionar ao histórico 24h
    if (this.totalPings % 5 === 0) {
      this.history24h.push({
        time: nowBr(),
        status: actualSuccess ? 'up' : 'down',
        responseTime: success ? result.responseTime : null,
        source: this.source
      });
      if (this.history24h.length > 288) {
        this.history24h.shift();
      }
    }

    if (actualSuccess) {
      this.lastSuccess = nowBr();
      this.successfulPings++;
      this.lastResponseTime = result.responseTime;

      // Calcular média de tempo de resposta
      if (this.avgResponseTime === null) {
        this.avgResponseTime = result.responseTime;
      } else {
        this.avgResponseTime = Math.round((this.avgResponseTime * 0.8) + (result.responseTime * 0.2));
      }

      const wasDown = this.isDown;
      this.consecutiveFailures = 0;
      if (wasDown) {
        this.isDown = false;
        this.lastChange = nowBr();
      }
    } else {
      this.lastFailure = nowBr();
      this.consecutiveFailures += 1;
      if (!this.isDown && this.consecutiveFailures >= LOSS_THRESHOLD) {
        this.isDown = true;
        this.lastChange = nowBr();
      }
    }

    this.previousStatus = this.isDown;
  }

  markProbeOffline() {
    console.log(`📡 Probe offline detectado para ${this.ip}`);
    // Não marcar como down imediatamente, apenas parar updates
  }

  hasStatusChanged() {
    return this.previousStatus !== null && this.previousStatus !== this.isDown;
  }

  createEvent() {
    return {
      type: this.isDown ? 'queda' : 'recuperacao',
      ip: this.ip,
      at: this.lastChange,
      losses: this.consecutiveFailures,
      source: this.source
    };
  }

  getProbeConfig() {
    return {
      interval: PING_INTERVAL_MS,
      timeout: 5000,
      checkType: this.checkType,
      port: this.port,
      path: this.path
    };
  }

  snapshot() {
    const uptime = this.totalPings > 0 ? ((this.successfulPings / this.totalPings) * 100).toFixed(1) : '0.0';
    return {
      ip: this.ip,
      source: this.source,
      isDown: this.isDown,
      consecutiveFailures: this.consecutiveFailures,
      lastSuccess: this.lastSuccess,
      lastFailure: this.lastFailure,
      lastChange: this.lastChange,
      startTime: this.startTime,
      uptime: uptime,
      totalPings: this.totalPings,
      successfulPings: this.successfulPings,
      lastResponseTime: this.lastResponseTime,
      avgResponseTime: this.avgResponseTime,
      history24h: this.history24h.slice(-288), // Últimas 24h (5min intervals)
      group: this.group,
      checkType: this.checkType,
      port: this.port,
      path: this.path,
      threshold: LOSS_THRESHOLD,
      antiFlap: this.antiFlap,
    };
  }

  tick() {
    const startTime = Date.now();
    const args = process.platform === 'win32' ? ['-n', '1', this.ip] : ['-c', '1', '-W', '1', this.ip];
    const cmd = 'ping';
    const proc = spawn(cmd, args);
    let exited = false;
    let responseTime = null;

    let output = '';
    proc.stdout.on('data', (data) => {
      output += data.toString();
    });

    proc.on('close', (code) => {
      if (exited) return; // evitar duplo close
      exited = true;
      const endTime = Date.now();
      responseTime = endTime - startTime;

      this.totalPings++;
      const success = code === 0;

      // Adicionar ao histórico 24h (a cada 5 minutos para economizar memória)
      if (this.totalPings % 5 === 0) {
        this.history24h.push({
          time: nowBr(),
          status: success ? 'up' : 'down',
          responseTime: success ? responseTime : null
        });
        if (this.history24h.length > 288) { // 24h * 60min / 5min
          this.history24h.shift();
        }
      }

      if (success) {
        this.lastSuccess = nowBr();
        this.successfulPings++;
        this.lastResponseTime = responseTime;

        // Calcular média de tempo de resposta
        if (this.avgResponseTime === null) {
          this.avgResponseTime = responseTime;
        } else {
          this.avgResponseTime = Math.round((this.avgResponseTime * 0.8) + (responseTime * 0.2));
        }

        const wasDown = this.isDown;
        this.consecutiveFailures = 0;
        if (wasDown) {
          this.isDown = false;
          this.lastChange = nowBr();
          const event = { type: 'recuperacao', ip: this.ip, at: this.lastChange };
          appendEventLog(event);
          sseBroadcast('event', event);
        }
      } else {
        this.lastFailure = nowBr();
        this.consecutiveFailures += 1;
        if (!this.isDown && this.consecutiveFailures >= LOSS_THRESHOLD) {
          this.isDown = true;
          this.lastChange = nowBr();
          const event = { type: 'queda', ip: this.ip, at: this.lastChange, losses: this.consecutiveFailures };
          appendEventLog(event);
          sseBroadcast('event', event);
        }
      }
      sseBroadcast('status', this.snapshot());
    });

    // Segurança: timeout duro por garantia (2x o intervalo)
    setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (_) {}
    }, Math.max(PING_INTERVAL_MS * 2, 2500));
  }
}

class MonitorManager {
  constructor() {
    this.monitors = new Map(); // ip -> IpMonitor
  }

  start(ip, group = 'default', source = 'server', config = {}) {
    if (this.monitors.size >= MAX_MONITORS) {
      throw new Error(`Limite máximo de ${MAX_MONITORS} monitores atingido`);
    }

    // Validar IP (mas permitir IPs privados se há agent disponível)
    const validation = validateIP(ip);
    if (!validation.valid) {
      // Se é IP privado e temos um agent, permitir
      if (validation.needsAgent && source !== 'server') {
        console.log(`✅ IP privado ${ip} permitido para agent ${source}`);
      } else {
        throw new Error(validation.error + (validation.suggestion ? '. ' + validation.suggestion : ''));
      }
    }

    if (!this.monitors.has(ip)) {
      const m = new IpMonitor(ip, source);
      m.group = group;
      m.checkType = config.checkType || 'icmp';
      m.port = config.port;
      m.path = config.path;

      this.monitors.set(ip, m);

      // Se é probe, atribuir ao probe manager
      if (source !== 'server') {
        probeManager.assignTarget(ip, source, config);
      } else {
        m.start(); // Só inicia se for monitoramento do servidor
      }
    }
    return this.monitors.get(ip).snapshot();
  }

  stop(ip) {
    const m = this.monitors.get(ip);
    if (m) {
      m.stop();
      this.monitors.delete(ip);
    }
    return { ip, stopped: true };
  }

  list() {
    return Array.from(this.monitors.values()).map((m) => m.snapshot());
  }
}

const manager = new MonitorManager();

// Servidor HTTP e rotas
const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);
  const method = req.method || 'GET';

  // SSE stream
  if (method === 'GET' && parsed.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(`retry: 2000\n\n`);
    sseClients.add(res);
    // envia estado inicial
    res.write(`event: bootstrap\ndata: ${JSON.stringify({ monitors: manager.list(), threshold: LOSS_THRESHOLD })}\n\n`);

    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // API: status
  if (method === 'GET' && parsed.pathname === '/status') {
    return json(res, { monitors: manager.list(), threshold: LOSS_THRESHOLD });
  }

  // API: logs recentes (últimas 200 linhas)
  if (method === 'GET' && parsed.pathname === '/logs') {
    if (!fs.existsSync(EVENTS_LOG)) return json(res, { events: [] });
    fs.readFile(EVENTS_LOG, 'utf8', (err, data) => {
      if (err) return json(res, { events: [] });
      const lines = data.trim().split(/\r?\n/).slice(-200);
      const events = lines
        .map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter(Boolean);
      json(res, { events });
    });
    return;
  }

  // API: iniciar monitoramento
  if (method === 'POST' && parsed.pathname === '/monitor') {
    return readJson(req, (body) => {
      const ip = (body && body.ip || '').trim();
      const group = (body && body.group || 'default').trim();
      const source = (body && body.source || 'server').trim();
      const checkType = (body && body.checkType || 'icmp').trim();
      const port = body && body.port ? parseInt(body.port) : null;
      const path = (body && body.path || '/').trim();

      if (!ip) return json(res, { error: 'IP inválido' }, 400);

      try {
        const config = { checkType, port, path };
        const snapshot = manager.start(ip, group, source, config);
        sseBroadcast('status', snapshot);
        json(res, { ok: true, snapshot });
      } catch (err) {
        json(res, { error: err.message }, 400);
      }
    });
  }

  // API: parar monitoramento
  if (method === 'POST' && parsed.pathname === '/stop') {
    return readJson(req, (body) => {
      const ip = (body && body.ip || '').trim();
      if (!ip) return json(res, { error: 'IP inválido' }, 400);
      const resp = manager.stop(ip);
      sseBroadcast('stop', resp);
      json(res, { ok: true, ...resp });
    });
  }

  // API: backup manual
  if (method === 'POST' && parsed.pathname === '/backup') {
    backupMonitors();
    return json(res, { ok: true, message: 'Backup realizado com sucesso' });
  }

  // API: estatísticas gerais
  if (method === 'GET' && parsed.pathname === '/stats') {
    const monitors = manager.list();
    const stats = {
      total: monitors.length,
      online: monitors.filter(m => !m.isDown).length,
      offline: monitors.filter(m => m.isDown).length,
      avgUptime: monitors.length > 0 ?
        (monitors.reduce((acc, m) => acc + parseFloat(m.uptime), 0) / monitors.length).toFixed(1) : '0.0',
      groups: [...new Set(monitors.map(m => m.group))],
      totalPings: monitors.reduce((acc, m) => acc + m.totalPings, 0),
      successfulPings: monitors.reduce((acc, m) => acc + m.successfulPings, 0)
    };
    return json(res, stats);
  }

  // API: limpar eventos
  if (method === 'DELETE' && parsed.pathname === '/events') {
    fs.writeFile(EVENTS_LOG, '', (err) => {
      if (err) return json(res, { error: 'Erro ao limpar eventos' }, 500);
      json(res, { ok: true, message: 'Eventos limpos com sucesso' });
    });
    return;
  }

  // API: listar probes disponíveis
  if (method === 'GET' && parsed.pathname === '/probes') {
    return json(res, { probes: probeManager.getAvailableProbes() });
  }

  // API: validar IP
  if (method === 'POST' && parsed.pathname === '/validate-ip') {
    return readJson(req, (body) => {
      const ip = (body && body.ip || '').trim();
      if (!ip) return json(res, { error: 'IP requerido' }, 400);

      const validation = validateIP(ip);
      json(res, validation);
    });
  }

  // API: download do agent
  if (method === 'GET' && parsed.pathname === '/agent/download') {
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': 'attachment; filename="agent.js"'
    });

    // Retornar código do agent (será criado a seguir)
    const agentCode = generateAgentCode(req.headers.host || 'localhost:3000');
    return res.end(agentCode);
  }

  // API: Probe - registrar
  if (method === 'POST' && parsed.pathname === '/api/probe/register') {
    console.log('🔍 DEBUG: Recebido registro de probe');
    return readJson(req, (body) => {
      try {
        console.log('🔍 DEBUG: Body do registro:', body);
        const { probeId, metadata } = body;
        if (!probeId) {
          console.log('❌ DEBUG: probeId não fornecido');
          return json(res, { error: 'probeId requerido' }, 400);
        }

        probeManager.registerProbeHTTP(probeId, metadata);
        json(res, { ok: true, registered: true, probeId });
      } catch (error) {
        console.error('❌ DEBUG: Erro no registro:', error);
        json(res, { error: 'Erro interno' }, 500);
      }
    });
  }

  // API: Probe - heartbeat
  if (method === 'POST' && parsed.pathname === '/api/probe/heartbeat') {
    return readJson(req, (body) => {
      const { probeId, stats } = body;
      if (!probeId) return json(res, { error: 'probeId requerido' }, 400);

      // Atualizar estatísticas do probe
      const probe = probeManager.probes.get(probeId);
      if (probe) {
        probe.lastSeen = Date.now();
        probe.stats = { ...probe.stats, ...stats };
      }

      json(res, { ok: true });
    });
  }

  // API: Probe - buscar targets
  if (method === 'GET' && parsed.pathname.startsWith('/api/probe/') && parsed.pathname.endsWith('/targets')) {
    const probeId = parsed.pathname.split('/')[3];

    const targets = [];
    for (const [ip, monitor] of manager.monitors) {
      if (monitor.source === probeId) {
        targets.push({
          ip,
          config: monitor.getProbeConfig()
        });
      }
    }

    return json(res, { targets });
  }

  // API: Probe - reportar resultado
  if (method === 'POST' && parsed.pathname === '/api/probe/result') {
    return readJson(req, (body) => {
      const { probeId, ip, result } = body;
      if (!probeId || !ip || !result) {
        return json(res, { error: 'Dados incompletos' }, 400);
      }

      const monitor = manager.monitors.get(ip);
      if (monitor && monitor.source === probeId) {
        monitor.updateFromProbe(result);

        // Broadcast atualização
        sseBroadcast('status', monitor.snapshot());

        // Verificar eventos
        if (monitor.hasStatusChanged()) {
          const event = monitor.createEvent();
          sseBroadcast('event', event);
          appendEventLog(event);
        }
      }

      json(res, { ok: true });
    });
  }

  // CORS preflight simples
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  // Static files da pasta public
  let filePath = parsed.pathname === '/' ? '/index.html' : parsed.pathname;
  filePath = path.join(__dirname, 'public', path.normalize(filePath).replace(/^\\+|^\/+/, ''));
  serveStatic(filePath, res);
});

// Keep-alive para SSE
setInterval(() => {
  for (const res of sseClients) {
    try { res.write(': keep-alive\n\n'); } catch (_) {}
  }
}, 15000);

// Error handlers para evitar crashes
process.on('uncaughtException', (error) => {
  console.error('❌ ERRO NÃO TRATADO:', error);
  console.error('Stack:', error.stack);
  // Não terminar o processo, apenas logar
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ PROMISE REJEITADA:', reason);
  console.error('Promise:', promise);
});

server.on('error', (error) => {
  console.error('❌ ERRO DO SERVIDOR:', error);
});

server.listen(PORT, () => {
  console.log(`🚀 Servidor iniciado em http://localhost:${PORT}`);
  console.log(`⚠️ Threshold de perdas consecutivas: ${LOSS_THRESHOLD}`);
  console.log(`📊 Máximo de monitores: ${MAX_MONITORS}`);
  console.log(`💾 Backup automático a cada ${BACKUP_INTERVAL_HOURS}h`);
  console.log(`📁 Dados salvos em: ${DATA_DIR}`);

  // Backup automático inicial
  backupMonitors();

  // Agendar backups automáticos
  setInterval(() => {
    backupMonitors();
  }, BACKUP_INTERVAL_HOURS * 60 * 60 * 1000);
});

// Helpers HTTP
function json(res, obj, status = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function readJson(req, cb) {
  let data = '';
  req.on('data', (chunk) => { data += chunk; if (data.length > 1e6) req.destroy(); });
  req.on('end', () => {
    try { cb(JSON.parse(data || '{}')); }
    catch { cb({}); }
  });
}

function serveStatic(filePath, res) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Não encontrado');
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = contentTypeFor(ext);
    res.writeHead(200, { 'Content-Type': type });
    fs.createReadStream(filePath).pipe(res);
  });
}

function contentTypeFor(ext) {
  switch (ext) {
    case '.html': return 'text/html; charset=utf-8';
    case '.js': return 'application/javascript; charset=utf-8';
    case '.css': return 'text/css; charset=utf-8';
    case '.json': return 'application/json; charset=utf-8';
    default: return 'application/octet-stream';
  }
}

// Gerar código do agent para download
function generateAgentCode(serverHost) {
  return `#!/usr/bin/env node
/**
 * Agent Local para Monitoramento de IP
 * Conecta-se ao servidor central via HTTP polling
 * Executa pings localmente e reporta resultados
 */

const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const os = require('os');
const net = require('net');

// Configuração
const config = {
  serverUrl: 'http://${serverHost}',
  probeId: process.env.PROBE_ID || os.hostname(),
  interval: parseInt(process.env.PING_INTERVAL || '1000'),
  heartbeatInterval: 30000,
  location: process.env.PROBE_LOCATION || 'Local Network'
};

class NetworkProbe {
  constructor() {
    this.targets = new Map();
    this.running = false;
    this.stats = {
      totalPings: 0,
      successfulPings: 0,
      startTime: new Date().toISOString()
    };
  }

  async start() {
    console.log(\`🚀 Iniciando Agent: \${config.probeId}\`);
    console.log(\`📡 Servidor: \${config.serverUrl}\`);

    this.running = true;

    // Registrar no servidor
    await this.register();

    // Iniciar heartbeat
    setInterval(() => this.sendHeartbeat(), config.heartbeatInterval);

    // Buscar targets periodicamente
    setInterval(() => this.fetchTargets(), 10000);

    console.log('✅ Agent ativo e conectado!');
  }

  async register() {
    const metadata = {
      hostname: os.hostname(),
      platform: os.platform(),
      version: '1.0.0',
      location: config.location,
      arch: os.arch(),
      nodeVersion: process.version
    };

    try {
      const response = await this.httpRequest('/api/probe/register', 'POST', {
        probeId: config.probeId,
        metadata
      });
      console.log('📝 Registrado no servidor:', response);
    } catch (error) {
      console.error('❌ Erro ao registrar:', error.message);
    }
  }

  async sendHeartbeat() {
    try {
      await this.httpRequest('/api/probe/heartbeat', 'POST', {
        probeId: config.probeId,
        stats: this.stats,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      console.error('💔 Erro no heartbeat:', error.message);
    }
  }

  async fetchTargets() {
    try {
      const response = await this.httpRequest(\`/api/probe/\${config.probeId}/targets\`, 'GET');

      if (response.targets) {
        // Atualizar targets
        for (const target of response.targets) {
          if (!this.targets.has(target.ip)) {
            this.addTarget(target.ip, target.config);
          }
        }
      }
    } catch (error) {
      console.error('🎯 Erro ao buscar targets:', error.message);
    }
  }

  addTarget(ip, config) {
    console.log(\`➕ Adicionando target: \${ip} (\${config.checkType})\`);

    const target = {
      ip,
      config,
      timer: null
    };

    // Iniciar monitoramento
    target.timer = setInterval(() => {
      this.pingTarget(ip, config);
    }, config.interval || config.heartbeatInterval);

    this.targets.set(ip, target);
  }

  removeTarget(ip) {
    const target = this.targets.get(ip);
    if (target && target.timer) {
      clearInterval(target.timer);
      this.targets.delete(ip);
      console.log(\`➖ Removendo target: \${ip}\`);
    }
  }

  async pingTarget(ip, config) {
    const start = Date.now();
    this.stats.totalPings++;

    try {
      let result;

      switch (config.checkType) {
        case 'icmp':
          result = await this.pingICMP(ip);
          break;
        case 'tcp':
          result = await this.pingTCP(ip, config.port);
          break;
        case 'http':
          result = await this.pingHTTP(ip, config.path);
          break;
        default:
          result = await this.pingICMP(ip);
      }

      if (result.success) {
        this.stats.successfulPings++;
      }

      // Reportar resultado
      await this.reportResult(ip, result);

    } catch (error) {
      await this.reportResult(ip, {
        success: false,
        error: error.message,
        responseTime: Date.now() - start
      });
    }
  }

  async pingICMP(ip) {
    return new Promise((resolve) => {
      const start = Date.now();
      const isWindows = os.platform() === 'win32';
      const args = isWindows ? ['-n', '1', '-w', '5000', ip] : ['-c', '1', '-W', '5', ip];

      const proc = spawn('ping', args);
      let output = '';

      proc.stdout.on('data', (data) => output += data);
      proc.stderr.on('data', (data) => output += data);

      proc.on('close', (code) => {
        const responseTime = Date.now() - start;
        const success = code === 0;

        // Tentar extrair tempo real do ping
        const timeMatch = output.match(/time[<=](\\d+)ms/i);
        const actualTime = timeMatch ? parseInt(timeMatch[1]) : responseTime;

        resolve({
          success,
          responseTime: actualTime,
          checkType: 'icmp'
        });
      });

      // Timeout manual
      setTimeout(() => {
        proc.kill();
        resolve({
          success: false,
          responseTime: Date.now() - start,
          error: 'Timeout'
        });
      }, 10000);
    });
  }

  async pingTCP(ip, port) {
    return new Promise((resolve) => {
      const start = Date.now();
      const socket = new net.Socket();

      socket.setTimeout(5000);

      socket.connect(port, ip, () => {
        const responseTime = Date.now() - start;
        socket.destroy();
        resolve({
          success: true,
          responseTime,
          checkType: 'tcp',
          port
        });
      });

      socket.on('error', () => {
        resolve({
          success: false,
          responseTime: Date.now() - start,
          checkType: 'tcp',
          port
        });
      });

      socket.on('timeout', () => {
        socket.destroy();
        resolve({
          success: false,
          responseTime: Date.now() - start,
          error: 'Timeout',
          checkType: 'tcp'
        });
      });
    });
  }

  async pingHTTP(ip, path = '/') {
    return new Promise((resolve) => {
      const start = Date.now();
      const url = \`http://\${ip}\${path}\`;

      const req = http.get(url, (res) => {
        const responseTime = Date.now() - start;
        resolve({
          success: res.statusCode < 400,
          responseTime,
          statusCode: res.statusCode,
          checkType: 'http'
        });
      });

      req.on('error', () => {
        resolve({
          success: false,
          responseTime: Date.now() - start,
          checkType: 'http'
        });
      });

      req.setTimeout(5000, () => {
        req.destroy();
        resolve({
          success: false,
          responseTime: Date.now() - start,
          error: 'Timeout',
          checkType: 'http'
        });
      });
    });
  }

  async reportResult(ip, result) {
    try {
      await this.httpRequest('/api/probe/result', 'POST', {
        probeId: config.probeId,
        ip,
        result: {
          ...result,
          timestamp: new Date().toISOString()
        }
      });
    } catch (error) {
      console.error(\`📤 Erro ao reportar resultado para \${ip}:\`, error.message);
    }
  }

  httpRequest(path, method = 'GET', data = null) {
    return new Promise((resolve, reject) => {
      const url = new URL(config.serverUrl + path);
      const options = {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search,
        method,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': \`NetworkProbe/1.0 (\${config.probeId})\`
        }
      };

      if (data) {
        const jsonData = JSON.stringify(data);
        options.headers['Content-Length'] = Buffer.byteLength(jsonData);
      }

      const client = url.protocol === 'https:' ? https : http;
      const req = client.request(options, (res) => {
        let responseData = '';

        res.on('data', (chunk) => responseData += chunk);
        res.on('end', () => {
          try {
            const parsed = JSON.parse(responseData || '{}');
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(parsed);
            } else {
              reject(new Error(\`HTTP \${res.statusCode}: \${parsed.error || 'Unknown error'}\`));
            }
          } catch (err) {
            reject(new Error(\`Parse error: \${err.message}\`));
          }
        });
      });

      req.on('error', reject);
      req.setTimeout(10000, () => {
        req.destroy();
        reject(new Error('Request timeout'));
      });

      if (data) {
        req.write(JSON.stringify(data));
      }

      req.end();
    });
  }
}

// Inicializar
if (require.main === module) {
  const probe = new NetworkProbe();

  process.on('SIGINT', () => {
    console.log('\\n🛑 Parando agent...');
    process.exit(0);
  });

  process.on('uncaughtException', (error) => {
    console.error('❌ Erro não tratado:', error);
  });

  probe.start().catch(console.error);
}

module.exports = NetworkProbe;
`;
}

