(() => {
  const tbody = document.getElementById('tbody');
  const form = document.getElementById('formAdd');
  const ipInput = document.getElementById('ip');
  const groupSelect = document.getElementById('groupSelect');
  const sourceSelect = document.getElementById('sourceSelect');
  const checkTypeSelect = document.getElementById('checkTypeSelect');
  const portInput = document.getElementById('portInput');
  const pathInput = document.getElementById('pathInput');
  const eventsList = document.getElementById('events');
  const thresholdSpan = document.getElementById('threshold');
  const activeMonitorsSpan = document.getElementById('activeMonitors');
  const privateIpWarning = document.getElementById('privateIpWarning');
  const hideWarning = document.getElementById('hideWarning');
  const probeCount = document.getElementById('probeCount');
  const probeGrid = document.getElementById('probeGrid');
  const refreshProbes = document.getElementById('refreshProbes');
  const themeToggle = document.getElementById('themeToggle');
  const notifyToggle = document.getElementById('notifyToggle');
  const exportBtn = document.getElementById('exportBtn');
  const refreshInterval = document.getElementById('refreshInterval');
  const searchFilter = document.getElementById('searchFilter');
  const statusFilter = document.getElementById('statusFilter');
  const groupFilter = document.getElementById('groupFilter');
  const clearEvents = document.getElementById('clearEvents');
  const eventFilter = document.getElementById('eventFilter');

  const monitors = new Map(); // ip -> snapshot
  const probes = new Map(); // probeId -> probe info
  let currentSort = {field: 'ip', ascending: true};
  let notificationsEnabled = false;
  let currentRefreshInterval = 1000;
  let allEvents = [];
  let lastIpValidation = null;

  function fmt(val) { return val || '-'; }

  function sanitize(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // Gerenciamento de probes
  async function loadProbes() {
    try {
      const response = await fetch('/probes');
      const data = await response.json();

      probes.clear();
      probes.set('server', {
        id: 'server',
        metadata: { hostname: 'Servidor Central', location: 'Cloud' },
        online: true
      });

      for (const probe of data.probes) {
        probes.set(probe.id, probe);
      }

      updateProbeDisplay();
      updateSourceSelect();
    } catch (error) {
      console.error('Erro ao carregar probes:', error);
    }
  }

  function updateProbeDisplay() {
    const probeCards = Array.from(probes.values()).map(probe => {
      const isOnline = probe.id === 'server' || probe.online;
      const statusClass = isOnline ? 'online' : 'offline';
      const statusIcon = isOnline ? '🟢' : '🔴';
      const icon = probe.id === 'server' ? '📡' : '📍';

      return `
        <div class="probe-card ${probe.id === 'server' ? 'server-probe' : ''}">
          <div class="probe-header">
            <span class="probe-name">${icon} ${probe.metadata.hostname}</span>
            <span class="probe-status ${statusClass}">${statusIcon} ${isOnline ? 'Online' : 'Offline'}</span>
          </div>
          <div class="probe-details">
            <small>${probe.metadata.location || 'Local Network'}</small>
            ${probe.targets ? `<br><small>${probe.targets} targets ativos</small>` : ''}
          </div>
        </div>
      `;
    }).join('');

    probeGrid.innerHTML = probeCards;
    probeCount.textContent = `${probes.size} agents`;
  }

  function updateSourceSelect() {
    // Limpar opções antigas (exceto primeira)
    while (sourceSelect.children.length > 1) {
      sourceSelect.removeChild(sourceSelect.lastChild);
    }

    // Adicionar probes disponíveis
    for (const [id, probe] of probes) {
      if (id === 'server') continue; // Já está como primeira opção

      const option = document.createElement('option');
      option.value = id;
      option.textContent = `📍 ${probe.metadata.hostname} (${probe.online ? 'Online' : 'Offline'})`;
      option.disabled = !probe.online;
      sourceSelect.appendChild(option);
    }
  }

  // Validação de IP em tempo real
  async function validateIP(ip) {
    if (!ip) return null;

    try {
      const response = await fetch('/validate-ip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip })
      });

      return await response.json();
    } catch (error) {
      console.error('Erro na validação:', error);
      return null;
    }
  }

  function showPrivateIpWarning(suggestion) {
    privateIpWarning.style.display = 'block';
    if (suggestion) {
      privateIpWarning.querySelector('p').innerHTML = suggestion;
    }
  }

  function hidePrivateIpWarning() {
    privateIpWarning.style.display = 'none';
  }

  function createHistoryChart(history) {
    if (!history || history.length === 0) return '<div class="history-chart"></div>';
    const bars = history.slice(-30).map(h =>
      `<div class="history-bar history-${h.status}" title="${h.time}: ${h.status}"></div>`
    ).join('');
    return `<div class="history-chart">${bars}</div>`;
  }

  function getUptimeClass(uptime) {
    const uptimeNum = parseFloat(uptime);
    if (uptimeNum >= 99) return 'uptime-good';
    if (uptimeNum >= 95) return 'uptime-warn';
    return 'uptime-bad';
  }

  function formatResponseTime(time) {
    if (!time) return '-';
    return `${time}ms`;
  }

  function sortMonitors(monitors, field, ascending) {
    return monitors.sort((a, b) => {
      let valA = a[field];
      let valB = b[field];

      if (field === 'uptime') {
        valA = parseFloat(valA) || 0;
        valB = parseFloat(valB) || 0;
      } else if (field === 'responseTime') {
        valA = a.lastResponseTime || 9999;
        valB = b.lastResponseTime || 9999;
      } else if (typeof valA === 'string') {
        valA = valA.toLowerCase();
        valB = valB.toLowerCase();
      }

      if (valA < valB) return ascending ? -1 : 1;
      if (valA > valB) return ascending ? 1 : -1;
      return 0;
    });
  }

  function filterMonitors(monitors) {
    const searchTerm = searchFilter.value.toLowerCase();
    const statusFilterValue = statusFilter.value;
    const groupFilterValue = groupFilter.value;

    return monitors.filter(m => {
      const matchesSearch = !searchTerm || m.ip.toLowerCase().includes(searchTerm);
      const matchesStatus = statusFilterValue === 'all' ||
        (statusFilterValue === 'up' && !m.isDown) ||
        (statusFilterValue === 'down' && m.isDown);
      const matchesGroup = groupFilterValue === 'all' || m.group === groupFilterValue;

      return matchesSearch && matchesStatus && matchesGroup;
    });
  }

  function render() {
    const rows = [];
    let monitorsList = Array.from(monitors.values());

    // Aplicar filtros
    monitorsList = filterMonitors(monitorsList);

    // Aplicar ordenação
    monitorsList = sortMonitors(monitorsList, currentSort.field, currentSort.ascending);

    for (const m of monitorsList) {
      const uptimeClass = getUptimeClass(m.uptime);
      const sourceIcon = m.source === 'server' ? '📡' : '📍';
      const sourceName = m.source === 'server' ? 'Servidor' : (probes.get(m.source)?.metadata.hostname || m.source);
      const sourceClass = m.source === 'server' ? 'source-server' : 'source-agent';
      const checkClass = `check-${m.checkType}`;
      const checkIcon = m.checkType === 'icmp' ? '🏓' : m.checkType === 'tcp' ? '🔌' : '🌐';
      const checkLabel = m.checkType.toUpperCase() + (m.port ? `:${m.port}` : '') + (m.path && m.path !== '/' ? m.path : '');

      rows.push(`<tr>
        <td>
          <code>${sanitize(m.ip)}</code>
          <br><small class="group-badge">${sanitize(m.group)}</small>
        </td>
        <td class="${m.isDown ? 'down' : 'up'}">${m.isDown ? '🔴 DOWN' : '🟢 UP'}</td>
        <td>
          <span class="source-badge ${sourceClass}">${sourceIcon} ${sourceName}</span>
        </td>
        <td>
          <span class="check-badge ${checkClass}">${checkIcon} ${checkLabel}</span>
        </td>
        <td class="${uptimeClass}">
          ${m.uptime}%<br><small>${m.successfulPings}/${m.totalPings}</small>
          ${m.antiFlap?.enabled ? '<br><small>🛡️ Anti-flap</small>' : ''}
        </td>
        <td>
          ${formatResponseTime(m.lastResponseTime)}<br>
          <small>Média: ${formatResponseTime(m.avgResponseTime)}</small>
        </td>
        <td>${m.consecutiveFailures}</td>
        <td>${fmt(m.lastSuccess)}</td>
        <td>${createHistoryChart(m.history24h)}</td>
        <td><button data-stop="${m.ip}" class="btn-sm">🛑 Parar</button></td>
      </tr>`);
    }
    tbody.innerHTML = rows.join('');

    // Atualizar contador
    activeMonitorsSpan.textContent = `${monitors.size} monitores ativos`;
  }

  tbody.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-stop]');
    if (!btn) return;
    const ip = btn.getAttribute('data-stop');
    try {
      await fetch('/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ip }) });
      monitors.delete(ip);
      render();
    } catch (err) { console.error(err); }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ip = ipInput.value.trim();
    const group = groupSelect.value;
    const source = sourceSelect.value || 'server';
    const checkType = checkTypeSelect.value;
    const port = portInput.value ? parseInt(portInput.value) : null;
    const path = pathInput.value || '/';

    if (!ip) return;

    // Validar IP primeiro
    const validation = await validateIP(ip);
    if (validation && !validation.valid) {
      if (validation.needsAgent) {
        // Verificar se há agents locais disponíveis
        const hasLocalAgents = Array.from(probes.values()).some(p => p.id !== 'server' && p.online);

        if (!hasLocalAgents) {
          showPrivateIpWarning(validation.suggestion);
          return;
        } else if (source === 'server') {
          // Há agents disponíveis, mas o usuário selecionou servidor
          // Automaticamente selecionar um agent local
          const localAgent = Array.from(probes.values()).find(p => p.id !== 'server' && p.online);
          sourceSelect.value = localAgent.id;
          console.log(`🔄 IP privado detectado. Mudando automaticamente para agent: ${localAgent.id}`);
        }
      } else {
        alert(validation.error + (validation.suggestion ? '\\n' + validation.suggestion : ''));
        return;
      }
    }

    hidePrivateIpWarning();

    try {
      const payload = { ip, group, source, checkType };
      if (port) payload.port = port;
      if (path !== '/') payload.path = path;

      const res = await fetch('/monitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (data && data.snapshot) {
        monitors.set(data.snapshot.ip, data.snapshot);
        render();
        ipInput.value = '';
        // Reset form
        sourceSelect.value = 'server';
        checkTypeSelect.value = 'icmp';
        portInput.style.display = 'none';
        pathInput.style.display = 'none';
      } else if (data.error) {
        if (data.error.includes('IP Privado')) {
          showPrivateIpWarning(data.error);
        } else {
          alert(data.error);
        }
      }
    } catch (err) {
      console.error(err);
      alert('Erro ao adicionar monitor: ' + err.message);
    }
  });

  // Notificações do navegador
  async function requestNotificationPermission() {
    if ('Notification' in window) {
      const permission = await Notification.requestPermission();
      notificationsEnabled = permission === 'granted';
      updateNotifyButton();
    }
  }

  function showNotification(title, body, icon = null) {
    if (notificationsEnabled && 'Notification' in window) {
      new Notification(title, { body, icon: icon || '/favicon.ico' });
    }
  }

  function updateNotifyButton() {
    notifyToggle.textContent = notificationsEnabled ? '🔔' : '🔕';
    notifyToggle.title = notificationsEnabled ? 'Desativar notificações' : 'Ativar notificações';
  }

  // Sons personalizados de alerta
  function playAlert(type = 'down') {
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();

      if (type === 'down') {
        // Som de alerta (queda) - mais grave e longo
        o.type = 'sawtooth';
        o.frequency.value = 220;
        g.gain.setValueAtTime(0.001, audioCtx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.4, audioCtx.currentTime + 0.05);
        g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.8);
        o.start();
        o.stop(audioCtx.currentTime + 0.82);
      } else {
        // Som de recuperação - mais agudo e curto
        o.type = 'sine';
        o.frequency.value = 660;
        g.gain.setValueAtTime(0.001, audioCtx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.2, audioCtx.currentTime + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.2);
        o.start();
        o.stop(audioCtx.currentTime + 0.22);
      }

      o.connect(g);
      g.connect(audioCtx.destination);
    } catch (_) {}
  }

  function pushEvent(evt) {
    allEvents.unshift(evt); // Adicionar ao início do array
    if (allEvents.length > 1000) allEvents.pop(); // Limitar a 1000 eventos

    renderEvents();
  }

  function filterEvents() {
    const filterValue = eventFilter.value;
    if (filterValue === 'all') return allEvents;
    return allEvents.filter(evt => evt.type === filterValue);
  }

  function renderEvents() {
    const filteredEvents = filterEvents().slice(0, 200); // Mostrar apenas os 200 mais recentes

    eventsList.innerHTML = filteredEvents.map(evt => {
      const badge = evt.type === 'queda' ?
        '<span class="badge badge-red">🔴 QUEDA</span>' :
        '<span class="badge badge-green">🟢 OK</span>';
      return `<li>${badge} <code>${sanitize(evt.ip)}</code> <span class="time">${evt.at}</span></li>`;
    }).join('');
  }

  async function loadRecent() {
    try {
      const res = await fetch('/logs');
      const data = await res.json();
      allEvents = (data.events || []).reverse(); // Mais recentes primeiro
      renderEvents();
    } catch (err) { console.error(err); }
  }

  // Exportação de dados
  function exportData(format = 'json') {
    const data = {
      timestamp: new Date().toISOString(),
      monitors: Array.from(monitors.values()),
      events: allEvents.slice(0, 1000) // Últimos 1000 eventos
    };

    let content, filename, mimeType;

    if (format === 'csv') {
      const csvMonitors = data.monitors.map(m =>
        `"${m.ip}","${m.isDown ? 'DOWN' : 'UP'}","${m.uptime}%","${m.lastResponseTime || 0}ms","${m.consecutiveFailures}","${m.lastSuccess || ''}","${m.startTime}"`
      ).join('\n');

      content = `IP,Status,Uptime,Ping,Perdas,Último Sucesso,Desde\n${csvMonitors}`;
      filename = `monitoramento-${new Date().toISOString().split('T')[0]}.csv`;
      mimeType = 'text/csv';
    } else {
      content = JSON.stringify(data, null, 2);
      filename = `monitoramento-${new Date().toISOString().split('T')[0]}.json`;
      mimeType = 'application/json';
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleBootstrap(data) {
    thresholdSpan.textContent = `⚠️ Alerta após ${data.threshold} perdas`;
    (data.monitors || []).forEach((m) => monitors.set(m.ip, m));
    render();
  }

  function handleStatus(m) {
    monitors.set(m.ip, m);
    render();
  }

  function handleStop(info) {
    monitors.delete(info.ip);
    render();
  }

  function handleEvent(evt) {
    pushEvent(evt);

    if (evt.type === 'queda') {
      playAlert('down');
      showNotification(
        '🔴 IP Offline!',
        `${evt.ip} está fora do ar (${evt.losses} perdas consecutivas)`
      );
    } else {
      playAlert('up');
      showNotification(
        '🟢 IP Recuperado!',
        `${evt.ip} voltou a responder`
      );
    }
  }

  // Event Listeners para novas funcionalidades
  checkTypeSelect.addEventListener('change', () => {
    const checkType = checkTypeSelect.value;
    portInput.style.display = checkType === 'tcp' ? 'block' : 'none';
    pathInput.style.display = checkType === 'http' ? 'block' : 'none';

    // Validar IP quando mudamos o tipo de check
    if (ipInput.value.trim()) {
      validateIP(ipInput.value.trim()).then(validation => {
        if (validation && !validation.valid && validation.needsAgent) {
          // Verificar se há agents locais disponíveis
          const hasLocalAgents = Array.from(probes.values()).some(p => p.id !== 'server' && p.online);

          if (!hasLocalAgents) {
            showPrivateIpWarning(validation.suggestion);
          } else {
            hidePrivateIpWarning();
          }
        } else {
          hidePrivateIpWarning();
        }
      });
    }
  });

  ipInput.addEventListener('input', async () => {
    const ip = ipInput.value.trim();
    if (ip && ip !== lastIpValidation) {
      lastIpValidation = ip;

      // Debounce validation
      setTimeout(async () => {
        if (ipInput.value.trim() === ip) {
          const validation = await validateIP(ip);
          if (validation && !validation.valid && validation.needsAgent) {
            // Verificar se há agents locais disponíveis
            const hasLocalAgents = Array.from(probes.values()).some(p => p.id !== 'server' && p.online);

            if (!hasLocalAgents) {
              showPrivateIpWarning(validation.suggestion);
            } else {
              hidePrivateIpWarning();
            }
          } else {
            hidePrivateIpWarning();
          }
        }
      }, 500);
    } else if (!ip) {
      hidePrivateIpWarning();
    }
  });

  hideWarning.addEventListener('click', hidePrivateIpWarning);

  refreshProbes.addEventListener('click', loadProbes);

  // Event Listeners originais
  themeToggle.addEventListener('click', () => {
    const currentTheme = document.documentElement.getAttribute('data-theme');
    const newTheme = currentTheme === 'light' ? null : 'light';
    document.documentElement.setAttribute('data-theme', newTheme || 'dark');
    themeToggle.textContent = newTheme === 'light' ? '☀️' : '🌙';
    localStorage.setItem('theme', newTheme || 'dark');
  });

  notifyToggle.addEventListener('click', () => {
    if (notificationsEnabled) {
      notificationsEnabled = false;
      updateNotifyButton();
    } else {
      requestNotificationPermission();
    }
  });

  exportBtn.addEventListener('click', () => {
    const format = confirm('Exportar em CSV? (Cancelar = JSON)') ? 'csv' : 'json';
    exportData(format);
  });

  refreshInterval.addEventListener('change', (e) => {
    currentRefreshInterval = parseInt(e.target.value);
    // Reconectar SSE com novo intervalo se necessário
  });

  searchFilter.addEventListener('input', render);
  statusFilter.addEventListener('change', render);
  groupFilter.addEventListener('change', render);
  eventFilter.addEventListener('change', renderEvents);

  clearEvents.addEventListener('click', () => {
    if (confirm('Limpar todos os eventos?')) {
      allEvents = [];
      renderEvents();
    }
  });

  // Ordenação da tabela
  document.querySelector('thead').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (!th) return;

    const field = th.dataset.sort;
    if (currentSort.field === field) {
      currentSort.ascending = !currentSort.ascending;
    } else {
      currentSort.field = field;
      currentSort.ascending = true;
    }

    // Atualizar indicadores visuais
    document.querySelectorAll('.sort-arrow').forEach(arrow => arrow.textContent = '↕️');
    th.querySelector('.sort-arrow').textContent = currentSort.ascending ? '↑' : '↓';

    render();
  });

  // Conectar SSE
  const es = new EventSource('/events');
  es.addEventListener('bootstrap', (e) => handleBootstrap(JSON.parse(e.data)));
  es.addEventListener('status', (e) => handleStatus(JSON.parse(e.data)));
  es.addEventListener('stop', (e) => handleStop(JSON.parse(e.data)));
  es.addEventListener('event', (e) => handleEvent(JSON.parse(e.data)));
  es.addEventListener('probe_connected', (e) => {
    console.log('🔗 Probe conectado:', e.data);
    loadProbes(); // Recarregar lista de probes
  });
  es.addEventListener('probe_disconnected', (e) => {
    console.log('❌ Probe desconectado:', e.data);
    loadProbes(); // Recarregar lista de probes
  });

  // Carregar tema salvo
  const savedTheme = localStorage.getItem('theme') || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);
  themeToggle.textContent = savedTheme === 'light' ? '☀️' : '🌙';

  // Inicializar
  updateNotifyButton();
  loadRecent();
  loadProbes(); // Carregar probes disponíveis

  // Recarregar probes periodicamente
  setInterval(loadProbes, 30000);
})();
