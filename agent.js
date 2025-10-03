#!/usr/bin/env node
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
  serverUrl: process.env.SERVER_URL || 'http://localhost:3000',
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

    console.log(`🔧 Configuração:`);
    console.log(`   Servidor: ${config.serverUrl}`);
    console.log(`   Agent ID: ${config.probeId}`);
    console.log(`   Local: ${config.location}`);
    console.log('');
  }

  async start() {
    console.log(`🚀 Iniciando Agent: ${config.probeId}`);
    console.log(`📡 Conectando ao servidor: ${config.serverUrl}`);

    this.running = true;

    try {
      // Registrar no servidor
      await this.register();

      // Iniciar heartbeat
      setInterval(() => this.sendHeartbeat().catch(err =>
        console.log('❌ Heartbeat falhou:', err.message)
      ), config.heartbeatInterval);

      // Buscar targets periodicamente
      setInterval(() => this.fetchTargets().catch(err =>
        console.log('❌ Busca de targets falhou:', err.message)
      ), 10000);

      console.log('✅ Agent ativo e conectado!');
      console.log('Para parar: Ctrl+C');
      console.log('====================================');
    } catch (error) {
      console.error('❌ Erro ao iniciar agent:', error.message);
      console.log('⏳ Tentando novamente em 5 segundos...');
      setTimeout(() => this.start(), 5000);
    }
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

    console.log('📝 Tentando registrar no servidor...');

    try {
      const response = await this.httpRequest('/api/probe/register', 'POST', {
        probeId: config.probeId,
        metadata
      });
      console.log('✅ Registrado no servidor com sucesso');
      return response;
    } catch (error) {
      console.error('❌ Erro ao registrar:', error.message);
      console.log(`⏳ Tentando novamente em 10 segundos...`);

      // Não fazer retry infinito aqui, deixar o start() gerenciar
      throw error;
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
      const response = await this.httpRequest(`/api/probe/${config.probeId}/targets`, 'GET');

      if (response.targets) {
        // Remover targets que não existem mais
        for (const [ip] of this.targets) {
          const stillExists = response.targets.some(t => t.ip === ip);
          if (!stillExists) {
            this.removeTarget(ip);
          }
        }

        // Adicionar novos targets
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
    console.log(`➕ Adicionando target: ${ip} (${config.checkType})`);

    const target = {
      ip,
      config,
      timer: null
    };

    // Iniciar monitoramento
    target.timer = setInterval(() => {
      this.pingTarget(ip, config);
    }, config.interval || 1000);

    this.targets.set(ip, target);
  }

  removeTarget(ip) {
    const target = this.targets.get(ip);
    if (target && target.timer) {
      clearInterval(target.timer);
      this.targets.delete(ip);
      console.log(`➖ Removendo target: ${ip}`);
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
        const timeMatch = output.match(/time[<=](\d+)ms/i);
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
      const url = `http://${ip}${path}`;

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
      console.error(`📤 Erro ao reportar resultado para ${ip}:`, error.message);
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
          'User-Agent': `NetworkProbe/1.0 (${config.probeId})`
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
              reject(new Error(`HTTP ${res.statusCode}: ${parsed.error || 'Unknown error'}`));
            }
          } catch (err) {
            reject(new Error(`Parse error: ${err.message}`));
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
    console.log('\n🛑 Parando agent...');
    process.exit(0);
  });

  process.on('uncaughtException', (error) => {
    console.error('❌ Erro não tratado:', error);
  });

  probe.start().catch(console.error);
}

module.exports = NetworkProbe;