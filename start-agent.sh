#!/bin/bash

echo "===================================="
echo "  AGENT LOCAL - MONITORAMENTO DE IP"
echo "===================================="
echo

# Verificar se Node.js está instalado
if ! command -v node &> /dev/null; then
    echo "❌ Node.js não encontrado!"
    echo
    echo "Por favor, instale Node.js:"
    echo "https://nodejs.org/"
    echo
    exit 1
fi

echo "✅ Node.js detectado: $(node --version)"
echo

# Verificar se agent.js existe
if [ ! -f "agent.js" ]; then
    echo "❌ Arquivo agent.js não encontrado!"
    echo
    echo "Para baixar o agent, acesse:"
    echo "http://localhost:3000/agent/download"
    echo
    echo "Ou execute: curl -o agent.js http://localhost:3000/agent/download"
    echo
    exit 1
fi

echo "✅ Agent encontrado!"
echo

# Definir variáveis padrão
PROBE_ID=${PROBE_ID:-$(hostname)}
PROBE_LOCATION=${PROBE_LOCATION:-"Rede Local"}
SERVER_URL=${SERVER_URL:-"http://localhost:3000"}

# Permitir customização via argumentos
if [ "$1" != "" ]; then
    SERVER_URL="$1"
fi

if [ "$2" != "" ]; then
    PROBE_ID="$2"
fi

if [ "$3" != "" ]; then
    PROBE_LOCATION="$3"
fi

echo "🚀 Iniciando Agent Local..."
echo

# Configurar variáveis de ambiente e executar
export PROBE_ID="$PROBE_ID"
export PROBE_LOCATION="$PROBE_LOCATION"
export SERVER_URL="$SERVER_URL"

# Trap para limpeza
trap 'echo -e "\n🛑 Agent finalizado."; exit 0' INT

node agent.js

echo
echo "Agent finalizado."