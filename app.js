import {apiUrl} from '/paje-ui/js/core/TriboOrigin.js';

const endpoints = '/api/apps/tribo-os--49ac9598b37e49078cd6efa29666c223/hardware';
const titles = ['hardware', 'checks', 'plan', 'result'];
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

function setValue(name, value) {
  content.querySelector('[data-value="' + name + '"]').textContent = value;
}

const gpu = () => inventory?.cards[gpuIndex];
const version = () => gpu()?.drivers[versionIndex];

function deviceId(card) {
  const id = card.vendor + ':' + card.device;
  return card.subvendor && card.subdevice ? id + ' · subsistema ' + card.subvendor + ':' + card.subdevice : id;
}

function verification() {
  return [
    ['Placa NVIDIA', gpu().name + ' · ' + deviceId(gpu())],
    ['Versão e pacote', version().version + ' · ' + version().port],
    ['Kernel detectado', inventory.kernel + ' · ' + inventory.arch],
    ['Compatibilidade PCI', 'Confirmada na lista da NVIDIA para a versão escolhida'],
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
  next.disabled = busy || !version();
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
    const response = await fetch(apiUrl(endpoints), {
      credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(22000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(response.status === 503 && typeof data.detail === 'string'
      ? data.detail : 'A consulta do hardware falhou. Abra a versão instalada pela Loja e tente novamente.');
    inventory = data;
    gpuIndex = 0;
    versionIndex = 0;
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

function render(focusHeading = true) {
  content.replaceChildren(document.getElementById(titles[step]).content.cloneNode(true));
  steps.forEach((button, index) => {
    button.disabled = index > furthest;
    if (index === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  back.hidden = step === 0;
  report.hidden = step !== 3;
  next.hidden = step === 3;
  next.disabled = false;
  next.textContent = ['Verificar versão', 'Revisar plano', 'Gerar relatório'][step] || '';

  if (step === 0) {
    document.getElementById('detect').onclick = detect;
    document.getElementById('gpu').onchange = event => {
      gpuIndex = Number(event.target.value);
      versionIndex = 0;
      resetProgress();
      showHardware();
    };
    document.getElementById('driver').onchange = event => {
      versionIndex = Number(event.target.value);
      resetProgress();
      showHardware();
    };
    showHardware();
  } else if (step === 2) {
    setValue('chosen', gpu().name + ' · ' + version().port + ' ' + version().version);
  } else {
    renderRows(verification());
    if (step === 1) setValue('checkResult', 'O relatório registra o plano para validação no equipamento.');
  }
  if (focusHeading) content.querySelector('h2').focus();
}

function goTo(target) {
  step = target;
  furthest = Math.max(furthest, step);
  render();
}

for (const [index, button] of steps.entries()) {
  button.addEventListener('click', () => goTo(index));
}
back.addEventListener('click', () => goTo(step - 1));
next.addEventListener('click', () => goTo(step + 1));
report.addEventListener('click', () => {
  const text = [
    'Instalador NVIDIA · relatório de preparação',
    ...verification().map(([label, value]) => label + ': ' + value),
    'Endereço PCI: ' + gpu().slot,
    'Fonte NVIDIA: ' + version().source,
    'Nenhum driver foi instalado.',
    '',
  ].join('\n');
  const url = URL.createObjectURL(new Blob([text], {type: 'text/plain;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'tribo-nvidia-hardware.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

if (window.parent === window) {
  const preferredTheme = matchMedia('(prefers-color-scheme: light)');
  const applyTheme = ({matches}) => {
    document.documentElement.dataset.theme = matches ? 'light' : 'dark';
  };
  applyTheme(preferredTheme);
  preferredTheme.addEventListener('change', applyTheme);
}
detect();
