#!/usr/bin/env node
/**
 * Script de teste para diagnosticar problemas do agent
 */

const http = require('http');
const os = require('os');

const config = {
  serverUrl: 'http://localhost:3000',
  probeId: 'TEST-AGENT'
};

console.log('🔧 TESTE DE CONECTIVIDADE DO AGENT');
console.log('===================================');
console.log(`Servidor: ${config.serverUrl}`);
console.log(`Agent ID: ${config.probeId}`);
console.log('');

async function testConnection() {
  console.log('1️⃣ Testando conexão básica...');

  try {
    const response = await httpRequest('/status', 'GET');
    console.log('✅ Servidor respondendo');
    console.log('📊 Status:', response);
  } catch (error) {
    console.error('❌ Servidor não responde:', error.message);
    return false;
  }

  console.log('');
  console.log('2️⃣ Testando registro do agent...');

  try {
    const response = await httpRequest('/api/probe/register', 'POST', {
      probeId: config.probeId,
      metadata: {
        hostname: os.hostname(),
        platform: os.platform(),
        test: true
      }
    });
    console.log('✅ Registro funcionando');
    console.log('📝 Resposta:', response);
  } catch (error) {
    console.error('❌ Erro no registro:', error.message);
    return false;
  }

  console.log('');
  console.log('3️⃣ Testando heartbeat...');

  try {
    const response = await httpRequest('/api/probe/heartbeat', 'POST', {
      probeId: config.probeId,
      stats: { test: true }
    });
    console.log('✅ Heartbeat funcionando');
    console.log('💓 Resposta:', response);
  } catch (error) {
    console.error('❌ Erro no heartbeat:', error.message);
    return false;
  }

  console.log('');
  console.log('4️⃣ Testando busca de targets...');

  try {
    const response = await httpRequest(`/api/probe/${config.probeId}/targets`, 'GET');
    console.log('✅ Busca de targets funcionando');
    console.log('🎯 Targets:', response);
  } catch (error) {
    console.error('❌ Erro na busca de targets:', error.message);
    return false;
  }

  return true;
}

function httpRequest(path, method = 'GET', data = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(config.serverUrl + path);
    const options = {
      hostname: url.hostname,
      port: url.port || 80,
      path: url.pathname,
      method,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'TestAgent/1.0'
      }
    };

    if (data) {
      const jsonData = JSON.stringify(data);
      options.headers['Content-Length'] = Buffer.byteLength(jsonData);
    }

    const req = http.request(options, (res) => {
      let responseData = '';

      res.on('data', (chunk) => responseData += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(responseData || '{}');
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${parsed.error || responseData}`));
          }
        } catch (err) {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ raw: responseData });
          } else {
            reject(new Error(`Parse error: ${err.message} - Response: ${responseData}`));
          }
        }
      });
    });

    req.on('error', (err) => {
      reject(new Error(`Conexão falhou: ${err.message}`));
    });

    req.setTimeout(5000, () => {
      req.destroy();
      reject(new Error('Timeout na requisição'));
    });

    if (data) {
      req.write(JSON.stringify(data));
    }

    req.end();
  });
}

// Executar teste
testConnection().then(success => {
  console.log('');
  if (success) {
    console.log('🎉 TODOS OS TESTES PASSARAM!');
    console.log('✅ Agent deve funcionar normalmente');
  } else {
    console.log('❌ ALGUNS TESTES FALHARAM');
    console.log('🔧 Verifique os erros acima');
  }
  console.log('');
}).catch(error => {
  console.error('');
  console.error('💥 ERRO GERAL:', error);
  console.error('');
});