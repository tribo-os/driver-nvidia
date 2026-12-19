# Instalador NVIDIA para Tribo OS

O Instalador NVIDIA 0.1.0 ensaia o fluxo para a GeForce RTX 3060 em quatro etapas. O operador seleciona um cenário, confere as verificações, revisa o plano e gera um relatório. Os cenários incluem GPU ausente, kernel incompatível e interrupção da ativação com retorno simulado. A interface usa os tokens do Pajé.

Esta edição é um aplicativo web estático. Todo o diagnóstico usa dados de cenário. A única gravação oferecida é o download voluntário do relatório pelo navegador.

## Pacote da Loja

```sh
python3 empacotar.py
python3 empacotar.py --catalogo
```

O primeiro comando gera o ZIP endereçado por SHA-256. O segundo imprime a ficha que vincula o ZIP ao commit que o contém. Para distribuição, a ficha entra em `tribo-os/apps/aplicativos.json`, o catálogo recebe a assinatura oficial e o registro de publicadores aponta para seu novo commit.

A pasta compartilhada da VM aceita uma cópia extraída do ZIP em `freebsd-minimal/apps/app/<id>`. Use **Vincular pasta** na Loja da VM para abrir essa cópia durante o desenvolvimento.

## Testes

Com as dependências Python do núcleo do Tribo OS instaladas, execute a partir deste repositório.

```sh
python3 -m unittest discover -s tests -v
```

Os testes usam temporários, uma chave de catálogo gerada para a execução e a implementação de instalação da Loja. Para exercitar também a vitrine e os quatro cenários no navegador, instale o Playwright no ambiente de teste e informe um executável Chromium compatível.

```sh
TRIBO_TEST_CHROMIUM=/usr/bin/chromium python3 -m unittest discover -s tests -v
```

A integração local serve os arquivos reais da Loja e do aplicativo. Os downloads do catálogo e do pacote vêm da pasta temporária. O teste não usa credenciais, assinatura ou registro da distribuição.

## Próximos marcos

1. **VM FreeBSD sem placa dedicada.** Abrir o app pela Loja, exercitar o cenário sem GPU e conferir o relatório e a recuperação simulada. O resultado esperado é um bloqueio explícito e a sessão gráfica intacta.
2. **RTX 3060 no equipamento de validação.** Registrar a revisão do kernel, a função PCI de vídeo e os módulos carregados. O diagnóstico inicial é somente leitura. O [FreeBSD Handbook](https://docs.freebsd.org/en/books/handbook/x11/#x-graphic-card-drivers) documenta a descoberta por `pciconf -lv` e a configuração de vídeo.
3. **Construção do driver.** Depois dos testes do instalador, identificar uma revisão de referência e mapear separadamente a camada de kernel, o firmware e as bibliotecas de espaço de usuário. O [código aberto dos módulos NVIDIA para Linux](https://github.com/NVIDIA/open-gpu-kernel-modules) documenta a camada específica do kernel Linux e a exigência de componentes correspondentes à versão.
4. **Ativação real.** Ensaiar recuperação por console, perda de vídeo e falha de ativação em ambiente isolado antes de habilitar instalação, mudança de configurações ou reboot pelo app.
