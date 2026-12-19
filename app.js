import {apiUrl, desktopOrigin} from '/paje-ui/js/core/TriboOrigin.js';

const appApi = '/api/apps/tribo-os--49ac9598b37e49078cd6efa29666c223/';
const titles = ['hardware', 'checks', 'plan', 'authorize', 'progress', 'result'];
const storeOrigin = desktopOrigin();
const componentNames = {nvidia: 'Driver NVIDIA', 'port:nvidia-settings': 'NVIDIA Settings'};
const states = {
  pronto: 'A Loja concluiu a instalação dos pacotes selecionados.',
  erro: 'A Loja informou erro. Consulte o log no relatório.',
  interrompido: 'A instalação foi interrompida. Confira os pacotes antes de repetir.',
};
const steps = [...document.querySelectorAll('[data-step]')];
const content = document.getElementById('content');
const back = document.getElementById('back');
const next = document.getElementById('next');
const report = document.getElementById('report');
const nativePanel = document.getElementById('native-panel');
const frame = document.getElementById('native-install');

let step = 0;
let furthest = 0;
let inventory = null;
let gpuIndex = 0;
let versionIndex = 0;
let busy = false;
let status = '';
let installSettings = false;
let installation = null;
let installed = null;
let readingInstalled = false;
let installing = false;
let storeReady = false;
let connectionTimer;

function setValue(name, value) {
  content.querySelector('[data-value="' + name + '"]').textContent = value;
}

const gpu = () => inventory?.cards[gpuIndex];
const version = () => gpu()?.drivers[versionIndex];
const mainDriver = () => gpu()?.drivers.find(item => item.port === 'x11/nvidia-driver');
const packageSelection = () => installSettings ? ['nvidia', 'port:nvidia-settings'] : ['nvidia'];

function selectDefaultVersion() {
  versionIndex = Math.max(0, gpu()?.drivers.indexOf(mainDriver()) ?? 0);
}

function deviceId(card) {
  const id = card.vendor + ':' + card.device;
  return card.subvendor && card.subdevice ? id + ' · subsistema ' + card.subvendor + ':' + card.subdevice : id;
}

function verification() {
  const reference = version();
  return [
    ['Placa NVIDIA', gpu().name + ' · ' + deviceId(gpu())],
    ['Versão de referência do Port', reference ? reference.version + ' · ' + reference.port : 'Indisponível'],
    ['Kernel detectado', inventory.kernel + ' · ' + inventory.arch],
    ['Compatibilidade PCI do ramo instalado pela Loja', mainDriver()
      ? 'Confirmada na lista da NVIDIA' : 'Ainda não confirmada', !mainDriver()],
    ['Pacote e ABI do kernel', 'A verificar antes de instalar', true],
    ['Plano de recuperação', 'A definir antes de ativar o módulo', true],
  ];
}

function renderRows(rows) {
  const list = content.querySelector('.results');
  for (const [label, status, pending] of rows) {
    const row = document.createElement('li');
    const text = document.createElement('span');
    const value = document.createElement('strong');
    text.textContent = label;
    value.textContent = status;
    if (pending) value.dataset.tone = 'warning';
    row.append(text, value);
    list.append(row);
  }
}

function resetProgress() {
  furthest = 0;
  installation = null;
  for (const button of steps.slice(1)) button.disabled = true;
}

function selectOptions(select, labels, selected, empty) {
  select.replaceChildren(...labels.map((label, index) => new Option(label, index)));
  if (!labels.length) select.add(new Option(empty, ''));
  select.disabled = !labels.length;
  if (labels.length) select.value = selected;
}

function showHardware() {
  const detect = document.getElementById('detect');
  const cardPicker = document.getElementById('gpu');
  const driverPicker = document.getElementById('driver');
  const cards = inventory?.cards || [];
  const card = gpu();
  const catalog = inventory?.catalog;
  const currentDriver = document.getElementById('current-driver');
  const refreshDriver = document.getElementById('refresh-driver');
  const driverState = {
    active: 'A NVIDIA está em uso nesta sessão gráfica.',
    loaded: 'O módulo está carregado. O uso pela sessão gráfica ainda não foi confirmado.',
    installed: 'O pacote está instalado. O módulo NVIDIA não está carregado.',
  };
  currentDriver.hidden = !installed?.version;
  document.querySelector('.detection').hidden = Boolean(installed?.version);
  if (installed?.version) {
    document.getElementById('current-driver-status').textContent =
      installed.version + ' · ' + (driverState[installed.video] || 'O estado da sessão gráfica não foi confirmado.');
    refreshDriver.disabled = readingInstalled;
    refreshDriver.textContent = readingInstalled ? 'Consultando…' : 'Atualizar estado';
  }
  next.hidden = Boolean(installed?.version);
  const notices = {
    partial: 'A consulta a alguns ramos falhou. A lista de versões pode estar incompleta.',
    unavailable: 'O catálogo de versões está indisponível. Tente detectar novamente.',
    architecture: 'O catálogo consultado cobre os drivers FreeBSD amd64.',
  };

  detect.disabled = busy;
  detect.textContent = busy ? 'Detectando…' : inventory || status ? 'Detectar novamente' : 'Detectar hardware';
  document.getElementById('hardware-status').textContent = status || notices[catalog] ||
    (inventory ? cards.length ? '' : 'Nenhuma GPU NVIDIA foi detectada no barramento PCI.' : '');
  document.getElementById('hardware-fields').hidden = !card || Boolean(installed?.version);
  next.disabled = busy || readingInstalled || !card || Boolean(installed?.version);
  if (!card) return;

  selectOptions(cardPicker, cards.map(item => item.name + ' · ' + item.slot), gpuIndex);
  selectOptions(driverPicker, card.drivers.map(item => item.version + ' · ' + item.port), versionIndex,
    catalog === 'complete' ? 'Nenhuma versão localizada para este PCI' : 'Nenhuma versão confirmada');
  setValue('slot', card.slot);
  setValue('pci', deviceId(card));
  setValue('kernel', inventory.kernel + ' · ' + inventory.arch);
}

async function detect() {
  inventory = null;
  resetProgress();
  busy = true;
  status = 'Consultando o inventário PCI e os ramos do FreeBSD Ports…';
  render(false);
  try {
    if (location.protocol === 'https:') {
      status = 'Abra o Instalador NVIDIA no desktop local do Tribo OS para consultar o hardware.';
      return;
    }
    const response = await fetch(apiUrl(appApi + 'hardware'), {
      credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(22000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(response.status === 503 && typeof data.detail === 'string'
      ? data.detail : 'A consulta do hardware falhou. Abra a versão instalada pela Loja e tente novamente.');
    inventory = data;
    gpuIndex = 0;
    selectDefaultVersion();
    status = '';
  } catch (error) {
    status = error instanceof TypeError || error instanceof DOMException
      ? 'A consulta do hardware está indisponível. Abra a versão instalada pela Loja e tente novamente.'
      : error.message;
  } finally {
    busy = false;
    render(false);
  }
}

window.addEventListener('message', event => {
  if ((step !== 3 && step !== 4) || event.source !== frame.contentWindow || event.origin !== storeOrigin
      || event.data?.type !== 'tribo:nvidia-install') return;

  const state = event.data.state;
  if (state === 'ready' && !storeReady) {
    clearTimeout(connectionTimer);
    if (event.data.progress !== true) {
      document.getElementById('store-status').textContent = 'Atualize a Loja para a versão 0.1.16 ou mais recente para acompanhar a instalação.';
      return;
    }
    storeReady = true;
    document.getElementById('store-status').hidden = true;
    nativePanel.hidden = false;
    frame.contentWindow.postMessage({
      type: 'tribo:nvidia-selection', components: packageSelection(),
      theme: document.documentElement.dataset.theme,
    }, storeOrigin);
  } else if (state === 'busy' || state === 'idle' || state === 'progress') {
    installing = state !== 'idle';
    if (state === 'progress' && step === 3) {
      step = 4;
      render(true, true);
    } else if (state === 'idle' && step === 4) {
      step = 3;
      render(false, true);
    }
    back.disabled = installing;
    steps.forEach((button, index) => { button.disabled = installing || index > furthest; });
  } else if (installing && Object.hasOwn(states, state)) {
    installing = false;
    const log = event.data.log;
    installation = {
      state, packages: packageSelection(), actualVersion: null, linuxEnable: null, reading: true,
      hardware: [...verification().map(([label, value]) => label + ': ' + value),
        'Endereço PCI: ' + gpu().slot, 'Fonte NVIDIA: ' + mainDriver().source],
      filename: 'nvidia-' + new Date().toISOString().replaceAll(':', '-') + '-' + crypto.randomUUID().slice(0, 8) + '.txt',
      log: typeof log === 'string' ? log.slice(-20000) : '',
    };
    goTo(5);
    void finishReport(installation);
  }
});

async function readInstalledStatus() {
  const response = await fetch(apiUrl(appApi + 'pacote-instalado'), {
    credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('A consulta do driver instalado falhou.');
  return response.json();
}

async function refreshInstalledDriver() {
  if (readingInstalled) return;
  readingInstalled = true;
  if (step === 0) showHardware();
  try {
    installed = await readInstalledStatus();
    if (installed.version) resetProgress();
  } catch {
    if (installed?.version) installed.video = null;
  } finally {
    readingInstalled = false;
    if (step === 0) showHardware();
  }
}

async function finishReport(outcome) {
  try {
    installed = await readInstalledStatus();
    outcome.actualVersion = installed.version;
    outcome.linuxEnable = installed.linux_enable;
  } catch {
    // The log can still be saved when the package or boot settings are unavailable.
  }
  outcome.reading = false;
  await saveReport(outcome);
}

const installedVersion = outcome => outcome.actualVersion || 'Sem versão confirmada pelo pkg';
const linuxCompatibility = outcome => ({YES: 'Habilitada (linux_enable=YES)',
  NO: 'Desabilitada (linux_enable=NO)'})[outcome.linuxEnable] || 'Estado não confirmado';

function render(focusHeading = true, keepStore = false) {
  clearTimeout(connectionTimer);
  content.replaceChildren(document.getElementById(titles[step]).content.cloneNode(true));
  steps.forEach((button, index) => {
    button.disabled = installing || index > furthest;
    if (index === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  back.hidden = step === 0 || step === 4;
  back.disabled = installing;
  report.hidden = step !== 5;
  next.hidden = step >= 3;
  next.disabled = false;
  next.textContent = ['Verificar versão', 'Escolher componentes', 'Revisar licença'][step] || '';
  nativePanel.hidden = !keepStore || (step !== 3 && step !== 4);
  frame.toggleAttribute('data-progress', step === 4);
  steps[4].disabled = true;

  if (step === 0) {
    document.getElementById('detect').onclick = detect;
    document.getElementById('refresh-driver').onclick = refreshInstalledDriver;
    document.getElementById('gpu').onchange = event => {
      gpuIndex = Number(event.target.value);
      selectDefaultVersion();
      resetProgress();
      showHardware();
    };
    document.getElementById('driver').onchange = event => {
      versionIndex = Number(event.target.value);
      resetProgress();
      showHardware();
    };
    showHardware();
  } else if (step === 1) {
    renderRows(verification());
    setValue('checkResult', 'Escolha os componentes antes de autorizar a instalação pela Loja.');
  } else if (step === 2) {
    const driver = mainDriver();
    setValue('chosen', driver ? gpu().name + ' · ' + driver.port : gpu().name);
    if (!driver || version() !== driver) {
      const note = content.querySelector('[data-value="branch-note"]');
      note.textContent = driver
        ? 'A versão selecionada em Hardware é uma referência. A Loja instala o ramo principal disponível no repositório.'
        : 'Você pode consultar a licença. A instalação depende da confirmação de compatibilidade do ramo principal com esta placa.';
      note.hidden = false;
    }
    const settings = document.getElementById('option-settings');
    settings.checked = installSettings;
    settings.onchange = () => {
      installSettings = settings.checked;
      installation = null;
      furthest = 2;
      steps[3].disabled = steps[4].disabled = true;
    };
  } else if (step === 3) {
    if (keepStore) {
      document.getElementById('store-status').hidden = true;
      if (focusHeading) content.querySelector('h2').focus();
      return;
    }
    storeReady = false;
    installation = null;
    furthest = 3;
    steps[5].disabled = true;
    if (!mainDriver()) {
      document.getElementById('store-status').textContent = 'A lista da NVIDIA ainda não confirmou o ramo principal para esta placa.';
      document.getElementById('installation-guide').hidden = true;
      document.getElementById('license-review').hidden = false;
      document.getElementById('retry-hardware').onclick = () => {
        goTo(0);
        detect();
      };
      if (focusHeading) content.querySelector('h2').focus();
      return;
    }
    frame.src = storeOrigin + '/loja/nvidia-install.html';
    connectionTimer = setTimeout(() => {
      document.getElementById('store-status').textContent =
        'O painel de instalação não respondeu. Confira se a Loja está na versão 0.1.16 ou mais recente.';
    }, 6000);
  } else if (step === 5) {
    setValue('installation-result', states[installation.state]);
    renderRows([
      ...verification(),
      ['Componentes solicitados', installation.packages.map(id => componentNames[id]).join(', ')],
      ['Ativação do módulo', 'Pendente de validação no equipamento', true],
    ]);
    renderReport();
  }
  if (focusHeading) content.querySelector('h2').focus();
}

function goTo(target) {
  if (installing || target === 4 || (target > 0 && !gpu()) || (target === 5 && !installation) ||
      (target > 0 && target < 4 && installed?.version)) return;
  step = target;
  furthest = Math.max(furthest, step);
  render();
}

for (const [index, button] of steps.entries()) {
  button.addEventListener('click', () => goTo(index));
}
back.addEventListener('click', () => goTo(step === 5 ? (installed?.version ? 0 : 2) : step - 1));
next.addEventListener('click', () => goTo(step + 1));
function reportText(outcome) {
  return [
    'Instalador NVIDIA · relatório da instalação',
    ...outcome.hardware,
    'Componentes solicitados: ' + outcome.packages.map(id => componentNames[id]).join(', '),
    'Resultado: ' + states[outcome.state],
    'Versão encontrada no sistema: ' + installedVersion(outcome),
    'Compatibilidade Linux no FreeBSD: ' + linuxCompatibility(outcome),
    'Ativação do módulo: pendente de validação no equipamento.',
    '',
    outcome.log || 'O painel da Loja não enviou o log desta operação.',
    '',
  ].join('\n');
}

function renderReport() {
  setValue('installed-version', installedVersion(installation));
  setValue('linux-compatibility', linuxCompatibility(installation));
  document.getElementById('report-text').value = reportText(installation);
  report.disabled = installation.reading || installation.saving || Boolean(installation.path);
  report.textContent = installation.path ? 'Salvo em Downloads' : 'Salvar em Downloads';
  document.getElementById('report-status').textContent = installation.path
    ? 'Relatório salvo em ' + installation.path
    : installation.error || 'Preparando o relatório para salvar em Downloads…';
}

async function saveReport(outcome) {
  if (!outcome || outcome.reading || outcome.saving || outcome.path) return;
  const refresh = () => { if (outcome === installation && step === 5) renderReport(); };
  outcome.saving = true;
  outcome.error = '';
  refresh();
  try {
    const bytes = new TextEncoder().encode(reportText(outcome));
    const content_b64 = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
    const response = await fetch(apiUrl('/api/apps/service-workspace.files/binario'), {
      method: 'POST', credentials: 'include', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({path: 'Downloads', name: outcome.filename, content_b64}),
      signal: AbortSignal.timeout(12000),
    });
    const result = await response.json();
    if (!response.ok || !result.ok || typeof result.path !== 'string') {
      throw new Error(typeof result.detail === 'string' ? result.detail : 'Falha no serviço de arquivos.');
    }
    outcome.path = result.path;
  } catch (error) {
    outcome.error = 'Não foi possível salvar em Downloads. O texto pode ser copiado ou salvo novamente.';
    if (!(error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError)) {
      outcome.error += ' ' + error.message;
    }
  } finally {
    outcome.saving = false;
    refresh();
  }
}

report.addEventListener('click', () => saveReport(installation));

if (window.parent === window) {
  const preferredTheme = matchMedia('(prefers-color-scheme: light)');
  const applyTheme = ({matches}) => {
    document.documentElement.dataset.theme = matches ? 'light' : 'dark';
  };
  applyTheme(preferredTheme);
  preferredTheme.addEventListener('change', applyTheme);
}
render(false);
await refreshInstalledDriver();
if (!installed?.version) void detect();
