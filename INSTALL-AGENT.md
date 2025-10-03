# 📍 Como Instalar o Agent Local

## 🎯 **Para que serve?**
O Agent Local permite monitorar **IPs internos** (192.168.x.x, 10.x.x.x) da sua rede local.

---

## 🚀 **Instalação Rápida**

### **1. Inicie o Servidor**
```bash
cd MonitoramentoWeb
node server.js
```
Acesse: http://localhost:3000

### **2. Baixe o Agent**
**Opção A:** Pelo navegador
- Acesse: http://localhost:3000/agent/download
- Salve como `agent.js`

**Opção B:** Por comando
```bash
# Windows
curl -o agent.js http://localhost:3000/agent/download

# Linux/Mac
curl -o agent.js http://localhost:3000/agent/download
```

### **3. Execute o Agent**

#### **Windows:**
```batch
# Opção 1: Script automático
start-agent.bat

# Opção 2: Manual
node agent.js
```

#### **Linux/Mac:**
```bash
# Opção 1: Script automático
./start-agent.sh

# Opção 2: Manual
node agent.js
```

---

## ✅ **Verificar se Funcionou**

### **No terminal do Agent:**
```
====================================
  AGENT LOCAL - MONITORAMENTO DE IP
====================================

✅ Node.js detectado: v18.x.x
✅ Agent encontrado!

🚀 Iniciando Agent Local...

🔧 Configuração:
   Servidor: http://localhost:3000
   Agent ID: SEU-COMPUTADOR
   Local: Rede Local

🚀 Iniciando Agent: SEU-COMPUTADOR
📡 Conectando ao servidor: http://localhost:3000
📝 Registrado no servidor
✅ Agent ativo e conectado!
```

### **No site (http://localhost:3000):**
- Seção "📡 Agents Conectados" deve mostrar seu agent
- Formulário deve ter opção "📍 SEU-COMPUTADOR"

---

## 🏠 **Usar o Agent**

1. **Acesse** http://localhost:3000
2. **Digite** um IP interno (ex: 192.168.1.1)
3. **Selecione** seu agent no campo "Origem"
4. **Clique** "🎯 Monitorar"

---

## 🔧 **Configuração Avançada**

### **Variáveis de Ambiente:**
```bash
# ID personalizado
set PROBE_ID=Escritorio-Principal

# Localização
set PROBE_LOCATION=Sala Server

# Servidor remoto
set SERVER_URL=https://seu-servidor.com

node agent.js
```

### **Argumentos por Script:**
```bash
# Windows
start-agent.bat https://seu-servidor.com Escritorio-Principal "Sala Server"

# Linux/Mac
./start-agent.sh https://seu-servidor.com Escritorio-Principal "Sala Server"
```

---

## ❓ **Problemas Comuns**

### **"Node.js não encontrado"**
Instale Node.js: https://nodejs.org/

### **"agent.js não encontrado"**
Baixe: http://localhost:3000/agent/download

### **"Erro ao registrar"**
- Verifique se o servidor está rodando
- Confirme a URL: http://localhost:3000

### **Agent não aparece no site**
- Aguarde 30 segundos
- Clique "🔄 Atualizar" na seção de agents
- Verifique logs do agent

---

## 🎯 **Exemplo Completo**

```bash
# Terminal 1: Servidor
node server.js

# Terminal 2: Agent
node agent.js

# Navegador: http://localhost:3000
# Adicionar IP: 192.168.1.1
# Origem: [Seu Agent]
# Tipo: ICMP Ping
```

**Resultado:** Monitoramento funcionando! 🎉