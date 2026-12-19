# Instalador NVIDIA para Tribo OS

O Instalador NVIDIA 0.2.0 consulta as GPUs do computador com `pciconf -lv`, ferramenta nativa do FreeBSD. O módulo da Loja executa apenas essa leitura, com argumentos fixos e sem privilégios administrativos. O painel mostra o modelo, o endereço PCI, os identificadores do dispositivo e do subsistema e o kernel em execução.

Para cada GPU, as versões exibidas vêm do FreeBSD Ports para amd64 e são comparadas com as listas de GPU publicadas pela NVIDIA para cada versão. A consulta usa os ramos principal, 580, 470, 390, 340 e 304. As listas das versões são obtidas automaticamente. Os identificadores do computador são comparados localmente e ficam fora das requisições públicas. Uma versão só aparece quando a tabela informa que ela suporta aquele dispositivo ou seu subsistema. As listas dos ramos são armazenadas em memória por até uma hora.

O resultado aponta a versão do port de referência. A disponibilidade no repositório de pacotes configurado, o suporte ao Xorg e a ABI do módulo ainda precisam ser validados antes de instalar. O operador pode revisar o plano e baixar um relatório. O painel não instala nem ativa o driver. Abra o aplicativo no desktop local do Tribo OS para acessar o inventário PCI.

- [FreeBSD Handbook — NVIDIA](https://docs.freebsd.org/en/books/handbook/x11/#x-graphic-card-drivers)
- [FreeBSD Ports — nvidia-driver](https://cgit.freebsd.org/ports/tree/x11/nvidia-driver)

## Pacote

```sh
python3 empacotar.py
python3 empacotar.py --catalogo
```

O primeiro comando gera o ZIP endereçado por SHA-256. O segundo imprime a ficha do ZIP incluído no commit. O catálogo oficial e o registro de publicadores validam a distribuição pela Loja.

## Testes locais

```sh
python3 -m unittest discover -s tests -v
TRIBO_TEST_CHROMIUM=/usr/bin/chromium python3 -m unittest discover -s tests -v
```

O segundo comando usa o Playwright para percorrer a Loja e a interface com um inventário PCI simulado. A conferência com o driver e a GPU físicos é feita separadamente no FreeBSD.
