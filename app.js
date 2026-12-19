const scenarios = {
  rtx3060: { gpu: 'GeForce RTX 3060', hasGpu: true, kernelMatches: true },
  semGpu: { gpu: 'Nenhuma NVIDIA presente', hasGpu: false, kernelMatches: true },
  kernel: { gpu: 'GeForce RTX 3060', hasGpu: true, kernelMatches: false },
  falha: { gpu: 'GeForce RTX 3060', hasGpu: true, kernelMatches: true, interrupted: true },
};

const titles = ['hardware', 'checks', 'plan', 'result'];
const steps = [...document.querySelectorAll('[data-step]')];
const content = document.getElementById('content');
const back = document.getElementById('back');
const next = document.getElementById('next');
const report = document.getElementById('report');

let step = 0;
let furthest = 0;
let scenarioId = 'rtx3060';

function setValue(name, value) {
  content.querySelector('[data-value="' + name + '"]').textContent = value;
}

function checks(scenario) {
  return [
    { label: 'GPU NVIDIA', status: scenario.hasGpu ? 'Presente no cenário' : 'Ausente', warning: !scenario.hasGpu },
    { label: 'Kernel e pacote', status: scenario.kernelMatches ? 'Compatíveis no cenário' : 'Incompatíveis', warning: !scenario.kernelMatches },
    { label: 'Retorno pelo console', status: 'Previsto no cenário' },
  ];
}

function results(scenario) {
  return [
    { label: 'Plano de recuperação', status: 'Ensaiado' },
    { label: 'Preparação do pacote', status: 'Ensaiada' },
    { label: 'Ativação', status: scenario.interrupted ? 'Interrompida no ensaio' : 'Ensaiada', warning: scenario.interrupted },
    { label: 'Sessão gráfica', status: scenario.interrupted ? 'Validação não iniciada' : 'Verificação ensaiada', warning: scenario.interrupted },
    { label: 'Retorno à configuração anterior', status: scenario.interrupted ? 'Recuperação ensaiada' : 'Não acionado' },
  ];
}

function renderRows(rows) {
  const list = content.querySelector('.results');
  for (const { label, status, warning } of rows) {
    const row = document.createElement('li');
    const text = document.createElement('span');
    const value = document.createElement('strong');
    text.textContent = label;
    value.textContent = status;
    if (warning) value.dataset.tone = 'warning';
    row.append(text, value);
    list.append(row);
  }
}

function render(focusHeading = true) {
  const scenario = scenarios[scenarioId];
  const blocked = !scenario.hasGpu || !scenario.kernelMatches;

  content.replaceChildren(document.getElementById(titles[step]).content.cloneNode(true));
  steps.forEach((button, index) => {
    button.disabled = index > furthest;
    if (index === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });

  back.hidden = step === 0;
  report.hidden = !(step === 3 || (step === 1 && blocked));
  next.hidden = step === 1 && blocked;
  next.textContent = ['Verificar cenário', 'Revisar plano', 'Simular instalação', 'Novo ensaio'][step];

  if (step === 0) {
    const select = document.getElementById('scenario');
    select.value = scenarioId;
    setValue('gpu', scenario.gpu);
    select.addEventListener('change', () => {
      scenarioId = select.value;
      furthest = 0;
      for (const button of steps.slice(1)) button.disabled = true;
      setValue('gpu', scenarios[scenarioId].gpu);
    });
  } else if (step === 1) {
    renderRows(checks(scenario));
    setValue('checkResult', blocked
      ? 'Ensaio bloqueado. Escolha outro cenário para continuar.'
      : 'O cenário pode avançar para a revisão do plano.');
  } else if (step === 3) {
    setValue('resultTitle', scenario.interrupted ? 'Recuperação ensaiada' : 'Ensaio concluído');
    renderRows(results(scenario));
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
next.addEventListener('click', () => {
  if (step === 3) {
    furthest = 0;
    goTo(0);
  } else {
    goTo(step + 1);
  }
});
report.addEventListener('click', () => {
  const scenario = scenarios[scenarioId];
  const rows = step === 3 ? [...checks(scenario), ...results(scenario)] : checks(scenario);
  const text = [
    'Instalador NVIDIA · relatório de simulação',
    'Cenário: ' + scenarioId,
    'GPU simulada: ' + scenario.gpu,
    'Resultado: ' + (step === 1 ? 'Ensaio bloqueado' : scenario.interrupted ? 'Recuperação ensaiada' : 'Ensaio concluído'),
    'Nenhum driver foi instalado.',
    '',
    ...rows.map(({ label, status }) => label + ': ' + status),
    '',
  ].join('\n');

  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'tribo-nvidia-simulacao.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

if (window.parent === window) {
  const preferredTheme = matchMedia('(prefers-color-scheme: light)');
  const applyTheme = ({ matches }) => {
    document.documentElement.dataset.theme = matches ? 'light' : 'dark';
  };
  applyTheme(preferredTheme);
  preferredTheme.addEventListener('change', applyTheme);
}
render(false);
