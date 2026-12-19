"""Valida a instalação web com a Loja real e um catálogo de laboratório."""
from contextlib import contextmanager, ExitStack
import hashlib
import io
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.testclient import TestClient
import uvicorn

APP = Path(__file__).resolve().parents[1]
DISTRO = APP.parents[1] / 'saci-os'
UI = DISTRO / 'web'
sys.path[:0] = [str(APP), str(DISTRO / 'instalador/api')]

from empacotar import build_package
import git_catalog
import webapps


@contextmanager
def http_server(api):
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(api, log_level='warning', ws='none'))
        thread = Thread(target=server.run, kwargs={'sockets': [listener]}, daemon=True)
        thread.start()
        try:
            deadline = monotonic() + 5
            while not server.started and thread.is_alive() and monotonic() < deadline:
                sleep(0.02)
            if not server.started:
                raise RuntimeError('O servidor do teste não iniciou.')
            yield f'http://127.0.0.1:{port}'
        finally:
            server.should_exit = True
            thread.join(timeout=5)


class LojaTest(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(TemporaryDirectory(prefix='tribo-nvidia-test-')))
        self.installed = root / 'installed'
        self.installed.mkdir()
        self.share = root / 'share'
        (self.share / 'app').mkdir(parents=True)
        self.manifest, package, payload, digest = build_package()
        self.ident = self.manifest['id']
        self.package = root / package.name
        self.package.write_bytes(payload)
        self.signature = root / 'aplicativos.sig'
        signed = root / 'aplicativos.json'
        revision = 'a' * 40
        entry = self.manifest | {
            'repositorio': 'tribo-os/driver-nvidia', 'commit': revision, 'sha256': digest,
        }
        signed.write_text(json.dumps({'versao': 1, 'apps': [entry]}, ensure_ascii=False), encoding='utf-8')

        private_key = root / 'private.pem'
        public_key = root / 'public.pem'
        for command in (
            ['genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', str(private_key)],
            ['pkey', '-in', str(private_key), '-pubout', '-out', str(public_key)],
            ['dgst', '-sha256', '-sign', str(private_key), '-out', str(self.signature), str(signed)],
        ):
            subprocess.run(['openssl', *command], capture_output=True, check=True)
        private_key.unlink()

        registry = root / 'registry'
        registry.mkdir()
        (registry / 'aplicativos.json').write_text('{"versao":1,"apps":[]}')
        (registry / 'publicadores.json').write_text(json.dumps({'versao': 1, 'publicadores': [{
            'github': 'tribo-os', 'catalogo': 'tribo-os/apps', 'commit': revision,
            'chave_publica': public_key.read_text(),
        }]}))
        source = root / 'catalog-source.json'
        settings = json.loads(git_catalog.SOURCE.read_text())
        settings['key_sha256'] = hashlib.sha256(public_key.read_bytes()).hexdigest()
        source.write_text(json.dumps(settings))

        downloads = {
            ('tribo-os/apps', revision, 'aplicativos.json'): signed,
            ('tribo-os/apps', revision, 'aplicativos.sig'): self.signature,
            ('tribo-os/driver-nvidia', revision, package.as_posix()): self.package,
        }

        def github_file(repo, ref, path):
            try:
                return downloads[repo, ref, path].open('rb')
            except KeyError as error:
                raise FileNotFoundError(path) from error

        def preview_access(request: Request):
            if request.method == 'POST' and request.headers.get('origin') != str(request.base_url).rstrip('/'):
                raise HTTPException(403)

        stack.enter_context(patch.multiple(git_catalog, SOURCE=source, WORKTREE=registry, github_file=github_file))
        stack.enter_context(patch.multiple(webapps, SHARE=self.share, INSTALLED=self.installed, check_local=preview_access))
        self.api = FastAPI()
        self.api.include_router(webapps.router)

        @self.api.get('/api/loja/nativos')
        def native_apps():
            return [{'id': 'firefox', 'nome': 'Firefox', 'descricao': 'Navegador',
                     'pacote': 'firefox', 'instalado': False}]

        self.native_selection = None
        self.native_licensed_calls = 0

        @self.api.post('/api/loja/instalar', status_code=202)
        def native_install(value: dict):
            self.native_licensed_calls += 1
            assert value['senha'] == 'senha-para-teste'
            self.native_selection = value['componentes']
            return {'iniciado': True}

        @self.api.get('/api/loja/ports/nvidia-settings')
        def settings_package():
            return {'id': 'nvidia-settings'}

        @self.api.get('/api/loja')
        def components():
            state = {'fase':'pronto', 'componentes':self.native_selection} if self.native_selection else {}
            return {'estado': state, 'pacotes_instalados': [], 'catalogo': {'componentes': [
                {'id': 'nvidia', 'nome': 'Driver NVIDIA do FreeBSD', 'categoria': 'drivers',
                 'descricao': 'Pacote de vídeo', 'pacotes': ['nvidia-driver']},
                {'id': 'git', 'nome': 'Git para desenvolvimento', 'categoria': 'desenvolvimento',
                 'descricao': 'Ferramenta', 'pacotes': ['git']},
                {'id': 'linux', 'nome': 'Compatibilidade Linux', 'categoria': 'compatibilidade',
                 'descricao': 'Ambiente Linux', 'pacotes': ['linux_base-rl9']},
            ]}}

        self.hardware_state = {'arch': 'amd64', 'kernel': '15.2-RC1', 'catalog': 'complete', 'cards': [{
            'name': 'GeForce RTX 3060', 'slot': 'pci0:1:0:0', 'vendor': '10de', 'device': '2503',
            'subvendor': '1043', 'subdevice': '8812', 'drivers': [
                {'port': 'x11/nvidia-driver', 'version': '620.85.02', 'source': 'https://download.nvidia.com/'},
                {'port': 'x11/nvidia-driver-580', 'version': '580.196.11', 'source': 'https://download.nvidia.com/'},
            ],
        }]}

        @self.api.get(f'/api/apps/{self.ident}/hardware')
        def hardware(request: Request):
            return JSONResponse(self.hardware_state, headers={
                'Access-Control-Allow-Origin': request.headers.get('Origin', ''),
                'Access-Control-Allow-Credentials': 'true',
            })

        @self.api.get(f'/api/apps/{self.ident}/pacote-instalado')
        def actual_version(request: Request):
            return JSONResponse({'version': '595.104.02_1'}, headers={
                'Access-Control-Allow-Origin': request.headers.get('Origin', ''),
                'Access-Control-Allow-Credentials': 'true',
            })

        store = Path(os.environ.get('TRIBO_TEST_STORE', APP.parent / 'loja'))
        self.api.mount('/loja', StaticFiles(directory=store, html=True))
        self.api.mount('/paje-ui', StaticFiles(directory=UI / 'paje-ui'))
        self.api.mount('/app/paje', StaticFiles(directory=UI / 'app/paje'))

        self.media = FastAPI()
        self.media.mount('/paje-ui', StaticFiles(directory=UI / 'paje-ui'))
        self.media.mount('/shell', StaticFiles(directory=UI / 'app/paje/css'))
        self.media.mount('/app', webapps.WebFiles(directory=self.installed))
        self.media.mount('/live/app', webapps.WebFiles(directory=self.share / 'app'))
        self.client = stack.enter_context(TestClient(self.api, headers={'Origin': 'http://testserver'}))

    def test_instala_lista_e_remove_pacote_assinado(self):
        response = self.client.post('/api/loja/apps/sincronizar')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['apps'][0]['git']['nome'], 'Instalador NVIDIA')
        endpoint = f'/api/loja/apps/{self.ident}'
        response = self.client.post(endpoint + '/git')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['apps'][0]['modo'], 'instalado')
        installed = self.installed / self.ident
        self.assertTrue(installed.is_symlink())
        self.assertEqual(json.loads((installed / 'tribo.json').read_text()), self.manifest)
        self.assertEqual(json.loads((installed / 'paje.json').read_text())['modulo'], 'servidor.hardware:router')
        self.assertTrue((installed / 'servidor/hardware.py').is_file())
        self.assertEqual(self.client.post(endpoint + '/remover').status_code, 200)
        self.assertFalse(installed.exists())

    def test_vincula_copia_da_pasta_compartilhada(self):
        _, _, payload, _ = build_package()
        with ZipFile(io.BytesIO(payload)) as archive:
            archive.extractall(self.share / 'app' / self.ident)
        entry = self.client.get('/api/loja/apps').json()['apps'][0]
        self.assertTrue(entry['disponivel'])
        self.assertIsNone(entry['modo'])
        response = self.client.post(f'/api/loja/apps/{self.ident}/vincular')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['apps'][0]['modo'], 'desenvolvimento')
        with TestClient(self.media) as media:
            response = media.get(f'/live/app/{self.ident}/index.html')
            self.assertEqual(response.status_code, 200)
            self.assertIn('Instalador NVIDIA', response.text)

    def test_rejeita_assinatura_e_pacote_alterados(self):
        self.assertEqual(self.client.post('/api/loja/apps/sincronizar').status_code, 200)
        cache = (self.installed / '.catalogo-git.json').read_bytes()
        self.signature.write_bytes(b'assinatura invalida')
        self.assertEqual(self.client.post('/api/loja/apps/sincronizar').status_code, 502)
        self.assertEqual((self.installed / '.catalogo-git.json').read_bytes(), cache)
        self.package.write_bytes(b'pacote alterado')
        response = self.client.post(f'/api/loja/apps/{self.ident}/git')
        self.assertEqual(response.status_code, 502)
        self.assertIn('SHA-256', response.json()['detail'])
        self.assertFalse((self.installed / self.ident).exists())
        self.assertEqual(list(self.installed.glob('.versao-*')), [])

    @unittest.skipUnless(os.environ.get('TRIBO_TEST_CHROMIUM'), 'Informe TRIBO_TEST_CHROMIUM para testar no navegador.')
    def test_fluxos_no_navegador(self):
        from playwright.sync_api import expect, sync_playwright

        with http_server(self.api) as origin, http_server(self.media) as media, sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.environ['TRIBO_TEST_CHROMIUM'])
            try:
                context = browser.new_context(viewport={'width': 1050, 'height': 700}, color_scheme='dark')
                context.add_init_script(f'window.__TRIBO_APP_ORIGIN__ = {json.dumps(media)}; window.__TRIBO_DESKTOP_ORIGIN__ = {json.dumps(origin)};')
                context.route('https://raw.githubusercontent.com/**', lambda route: route.fulfill(
                    content_type='image/svg+xml', path=APP / 'icon.svg',
                ))
                store = context.new_page()
                with store.expect_response(lambda response: response.url.endswith('/apps/sincronizar')):
                    store.goto(origin + '/loja/index.html')
                nav = store.get_by_role('navigation', name='Seções da loja')
                self.assertEqual(nav.get_by_role('button').all_text_contents(), [
                    'Explorar', 'Não instalados', 'Instalados', 'Ports do FreeBSD', 'Componentes', 'Drivers',
                ])
                driver = store.get_by_role('button', name='Instalador NVIDIA')
                firefox = store.get_by_role('button', name='Firefox')
                for tab in ('Explorar', 'Não instalados'):
                    nav.get_by_role('button', name=tab, exact=True).click()
                    expect(firefox).to_be_visible()
                    expect(driver).to_have_count(0)
                nav.get_by_role('button', name='Componentes', exact=True).click()
                component_frame = store.frame_locator('#components')
                expect(component_frame.get_by_text('Git para desenvolvimento')).to_be_visible()
                expect(component_frame.get_by_text('Driver NVIDIA do FreeBSD')).to_have_count(0)
                nav.get_by_role('button', name='Drivers', exact=True).click()
                expect(driver).to_be_visible()
                expect(firefox).to_have_count(0)
                if path := os.environ.get('TRIBO_TEST_DRIVERS_SCREENSHOT'):
                    store.screenshot(path=path, full_page=True)
                store.get_by_role('button', name='Drivers do FreeBSD', exact=True).click()
                expect(component_frame.get_by_text('Driver NVIDIA do FreeBSD')).to_be_visible()
                expect(component_frame.get_by_text('Git para desenvolvimento')).to_have_count(0)
                store.get_by_role('button', name='Voltar aos drivers da Loja', exact=True).click()
                driver.click()
                store.get_by_role('button', name='Instalar do Git').click()
                expect(store.get_by_role('button', name='Abrir', exact=True)).to_be_visible()
                nav.get_by_role('button', name='Instalados', exact=True).click()
                expect(driver).to_have_count(0)
                nav.get_by_role('button', name='Drivers', exact=True).click()
                driver.click()
                with store.expect_popup() as popup:
                    store.get_by_role('button', name='Abrir', exact=True).click()
                app = popup.value
                errors = []
                app.on('pageerror', lambda error: errors.append(str(error)))

                expect(app.get_by_label('Placa detectada')).to_be_visible()
                expect(app.get_by_text('pci0:1:0:0', exact=True)).to_be_visible()
                choose = app.get_by_label('Versão do driver para FreeBSD')
                choose.select_option(label='580.196.11 · x11/nvidia-driver-580')
                app.get_by_role('button', name='Verificar versão').click()
                expect(app.get_by_text('580.196.11 · x11/nvidia-driver-580', exact=True)).to_be_visible()
                app.get_by_role('button', name='Escolher componentes').click()
                expect(app.get_by_role('button', name='Revisar licença')).to_be_disabled()
                expect(app.get_by_role('checkbox', name='CUDA Toolkit', exact=True)).to_be_disabled()
                expect(app.get_by_role('checkbox', name='PyTorch com CUDA')).to_be_disabled()

                app.get_by_role('navigation', name='Etapas do assistente').get_by_role('button', name='Hardware').click()
                choose.select_option(label='620.85.02 · x11/nvidia-driver')
                app.get_by_role('button', name='Verificar versão').click()
                app.get_by_role('button', name='Escolher componentes').click()
                expect(app.get_by_role('heading', name='Componentes da instalação')).to_be_focused()
                app.get_by_role('checkbox', name='NVIDIA Settings').check()
                app.get_by_role('checkbox', name='Preparar ambiente Linux').check()
                app.get_by_role('button', name='Revisar licença').click()
                native = app.frame_locator('#native-install')
                expect(native.get_by_role('link', name='Licença do driver NVIDIA')).to_be_visible()
                expect(native.get_by_role('button', name='Instalar')).to_be_disabled()
                expect(app.get_by_role('navigation', name='Etapas do assistente').get_by_role('button', name='Relatório')).to_be_disabled()
                native.get_by_label('Senha da conta administradora do Tribo OS').fill('senha-para-teste')
                expect(native.get_by_role('button', name='Instalar')).to_be_disabled()
                self.assertEqual(self.native_licensed_calls, 0)
                native.get_by_label('Li e aceito a licença do driver NVIDIA.').check()
                native.get_by_role('button', name='Instalar').click()
                expect(app.get_by_role('heading', name='Relatório da instalação')).to_be_visible()
                expect(app.get_by_text('595.104.02_1', exact=True)).to_be_visible()
                self.assertEqual(self.native_selection, ['nvidia', 'linux', 'port:nvidia-settings'])
                with app.expect_download() as download:
                    app.get_by_role('button', name='Baixar relatório').click()
                text = download.value.path().read_text()
                self.assertIn('620.85.02', text)
                self.assertIn('595.104.02_1', text)
                self.assertIn('concluiu a instalação dos pacotes selecionados', text)
                self.assertNotIn('senha-para-teste', text)

                app.get_by_role('navigation', name='Etapas do assistente').get_by_role('button', name='Hardware').click()
                self.hardware_state['cards'] = []
                app.get_by_role('button', name='Detectar novamente').click()
                expect(app.get_by_text('Nenhuma GPU NVIDIA foi detectada no barramento PCI.')).to_be_visible()
                expect(app.get_by_role('button', name='Verificar versão')).to_be_disabled()
                app.set_viewport_size({'width': 360, 'height': 740})
                app.emulate_media(color_scheme='light')
                expect(app.locator('html')).to_have_attribute('data-theme', 'light')
                self.assertTrue(app.evaluate('document.documentElement.scrollWidth === innerWidth'))
                self.assertEqual(errors, [])
            finally:
                browser.close()
