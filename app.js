import {apiUrl, desktopOrigin} from '/paje-ui/js/core/TriboOrigin.js';

const appApi = '/api/apps/tribo-os--49ac9598b37e49078cd6efa29666c223/';
const titles = ['hardware', 'checks', 'plan', 'authorize', 'result'];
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

let step = 0;
let furthest = 0;
let inventory = null;
let gpuIndex = 0;
let versionIndex = 0;
let busy = false;
let status = '';
let installSettings = false;
let installation = null;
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
  const notices = {
    partial: 'A consulta a alguns ramos falhou. A lista de versões pode estar incompleta.',
    unavailable: 'O catálogo de versões está indisponível. Tente detectar novamente.',
    architecture: 'O catálogo consultado cobre os drivers FreeBSD amd64.',
  };

  detect.disabled = busy;
  detect.textContent = busy ? 'Detectando…' : inventory || status ? 'Detectar novamente' : 'Detectar hardware';
  document.getElementById('hardware-status').textContent = status || notices[catalog] ||
    (inventory ? cards.length ? '' : 'Nenhuma GPU NVIDIA foi detectada no barramento PCI.' : '');
  document.getElementById('hardware-fields').hidden = !card;
  next.disabled = busy || !card;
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
  const frame = document.getElementById('native-install');
  if (step !== 3 || !frame || event.source !== frame.contentWindow || event.origin !== storeOrigin
      || event.data?.type !== 'tribo:nvidia-install') return;

  const state = event.data.state;
  if (state === 'ready' && !storeReady) {
    storeReady = true;
    clearTimeout(connectionTimer);
    document.getElementById('store-status').hidden = true;
    frame.hidden = false;
    frame.contentWindow.postMessage({
      type: 'tribo:nvidia-selection', components: packageSelection(),
      theme: document.documentElement.dataset.theme,
    }, storeOrigin);
  } else if (state === 'busy' || state === 'idle' || state === 'progress') {
    installing = state !== 'idle';
    back.disabled = installing;
    steps.forEach((button, index) => { button.disabled = installing || index > furthest; });
    if (state === 'progress') {
      document.getElementById('installation-heading').textContent = 'Progresso da instalação';
      document.getElementById('installation-guide').hidden = true;
      frame.dataset.progress = '';
    }
  } else if (installing && Object.hasOwn(states, state)) {
    installing = false;
    const log = event.data.log;
    installation = {state, packages: packageSelection(), actualVersion: null,
      log: typeof log === 'string' ? log.slice(-20000) : ''};
    goTo(4);
    if (state === 'pronto') readInstalledVersion(installation);
  }
});

async function readInstalledVersion(outcome) {
  try {
    const response = await fetch(apiUrl(appApi + 'pacote-instalado'), {
      credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return;
    outcome.actualVersion = (await response.json()).version;
    if (outcome === installation && step === 4) {
      setValue('installed-version', installedVersion());
      renderReport();
    }
  } catch {
    // The Store has reported its result. The optional version lookup can fail independently.
  }
}

const installedVersion = () => installation?.actualVersion || 'Sem versão confirmada pelo pkg';

function render(focusHeading = true) {
  clearTimeout(connectionTimer);
  content.replaceChildren(document.getElementById(titles[step]).content.cloneNode(true));
  steps.forEach((button, index) => {
    button.disabled = installing || index > furthest;
    if (index === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  back.hidden = step === 0;
  back.disabled = installing;
  report.hidden = step !== 4;
  next.hidden = step >= 3;
  next.disabled = false;
  next.textContent = ['Verificar versão', 'Escolher componentes', 'Revisar licença'][step] || '';
  if (step !== 4) report.removeAttribute('href');

  if (step === 0) {
    document.getElementById('detect').onclick = detect;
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
    storeReady = false;
    installation = null;
    furthest = 3;
    steps[4].disabled = true;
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
    document.getElementById('native-install').src = storeOrigin + '/loja/nvidia-install.html';
    connectionTimer = setTimeout(() => {
      document.getElementById('store-status').textContent =
        'O painel de instalação não respondeu. Confira se a Loja está na versão 0.1.15 ou mais recente.';
    }, 6000);
  } else {
    setValue('installation-result', states[installation.state]);
    setValue('installed-version', installedVersion());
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
  if (installing || (target > 0 && !gpu()) || (target === 4 && !installation)) return;
  step = target;
  furthest = Math.max(furthest, step);
  render();
}

for (const [index, button] of steps.entries()) {
  button.addEventListener('click', () => goTo(index));
}
back.addEventListener('click', () => goTo(step - 1));
next.addEventListener('click', () => goTo(step + 1));
function renderReport() {
  const text = [
    'Instalador NVIDIA · relatório da instalação',
    ...verification().map(([label, value]) => label + ': ' + value),
    'Endereço PCI: ' + gpu().slot,
    'Fonte NVIDIA: ' + mainDriver().source,
    'Componentes solicitados: ' + installation.packages.map(id => componentNames[id]).join(', '),
    'Resultado: ' + states[installation.state],
    'Versão instalada: ' + installedVersion(),
    'Ativação do módulo: pendente de validação no equipamento.',
    '',
    installation.log || 'O painel da Loja não enviou o log desta operação.',
    '',
  ].join('\n');
  document.getElementById('report-text').value = text;
  report.href = 'data:text/plain;charset=utf-8,' + encodeURIComponent(text);
}

if (window.parent === window) {
  const preferredTheme = matchMedia('(prefers-color-scheme: light)');
  const applyTheme = ({matches}) => {
    document.documentElement.dataset.theme = matches ? 'light' : 'dark';
  };
  applyTheme(preferredTheme);
  preferredTheme.addEventListener('change', applyTheme);
}
detect();
