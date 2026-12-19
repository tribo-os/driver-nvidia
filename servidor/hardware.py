"""Inventário PCI somente leitura e comparação com as listas oficiais do FreeBSD."""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from html.parser import HTMLParser
import platform
from pathlib import Path
import re
import subprocess
import time
from urllib.request import Request, urlopen

from fastapi import APIRouter, HTTPException

router = APIRouter()
BRANCHES = ('', '-580', '-470', '-390', '-340', '-304')
PORTS = 'https://raw.githubusercontent.com/freebsd/freebsd-ports/main/x11'
NVIDIA = 'https://download.nvidia.com/XFree86/FreeBSD-x86_64'
FIELDS = re.compile(r'\b(class|vendor|device|subvendor|subdevice|chip|card)=0x([0-9a-f]+)\b', re.I)
LOCATION = re.compile(r'^[^@\s]+@(pci\d+:\d+:\d+:\d+):\s')
ID = re.compile(r'(?:0x)?([0-9a-f]{4})(?:\s+(?:0x)?([0-9a-f]{4})\s+(?:0x)?([0-9a-f]{4}))?', re.I)
DIST = re.compile(r'^SHA256 \(NVIDIA-FreeBSD-x86_64-(\d+\.\d+(?:\.\d+)?)[.]tar[.](?:xz|gz)\)', re.M)


def graphics_cards(report):
    cards = []
    card = None
    for line in report.splitlines():
        if line and not line[0].isspace():
            card = None
            slot = LOCATION.match(line)
            fields = {key.lower(): value.lower() for key, value in FIELDS.findall(line)}
            chip, board = fields.get('chip', ''), fields.get('card', '')
            vendor = fields.get('vendor', chip[-4:])
            device = fields.get('device', chip[:4])
            if not slot or vendor != '10de' or not fields.get('class', '').startswith('03') or not ID.fullmatch(device):
                continue
            card = {
                'slot': slot[1], 'vendor': vendor, 'device': device,
                'subvendor': fields.get('subvendor', board[-4:]),
                'subdevice': fields.get('subdevice', board[:4]),
                'name': 'NVIDIA PCI ' + vendor + ':' + device,
            }
            cards.append(card)
        elif card is not None:
            described = re.fullmatch(r"\s+device\s*=\s*'(.+)'\s*", line)
            if described:
                card['name'] = described[1]
    return cards


class SupportedChips(HTMLParser):
    """Only read the product tables before the separate legacy appendices."""

    def __init__(self):
        super().__init__()
        self.legacy = False
        self.row = None
        self.cell = None
        self.products = {}

    def handle_starttag(self, tag, attrs):
        if tag == 'a' and any(key in ('id', 'name') and (value or '').startswith('legacy_') for key, value in attrs):
            self.legacy = True
        if self.legacy:
            return
        if tag == 'tr':
            self.row = []
        elif tag == 'td' and self.row is not None:
            self.cell = []

    def handle_endtag(self, tag):
        if tag == 'td' and self.cell is not None and self.row is not None:
            self.row.append(' '.join(''.join(self.cell).split()))
            self.cell = None
        if tag == 'tr' and self.row is not None:
            if len(self.row) == 3 and (pci := ID.fullmatch(self.row[1])):
                device, subvendor, subdevice = pci.groups()
                key = tuple(value.lower() if value else '' for value in (device, subvendor, subdevice))
                self.products.setdefault(key, self.row[0])
            self.row = self.cell = None

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)


def read_text(url, limit):
    request = Request(url, headers={'User-Agent': 'TriboOS-Driver-NVIDIA/0.2'})
    with urlopen(request, timeout=4) as source:
        raw = source.read(limit + 1)
        if len(raw) > limit:
            raise ValueError('Resposta maior do que o esperado')
        return raw.decode('utf-8')


@lru_cache(maxsize=18)
def release(branch, cache_window):
    package = 'nvidia-driver' + branch
    distinfo = read_text(f'{PORTS}/{package}/distinfo', 16384)
    match = DIST.search(distinfo)
    if not match:
        raise ValueError('Versão FreeBSD amd64 não encontrada')
    version = match[1]
    source = f'{NVIDIA}/{version}/README/supportedchips.html'
    parser = SupportedChips()
    parser.feed(read_text(source, 512 * 1024))
    parser.close()
    if len(parser.products) < 20:
        raise ValueError('Lista de GPUs incompleta')
    return {'port': 'x11/' + package, 'version': version, 'source': source}, parser.products


def list_releases():
    window = int(time.monotonic() // 3600)

    def lookup(branch):
        try:
            return release(branch, window)
        except (OSError, ValueError):
            return None

    with ThreadPoolExecutor(max_workers=len(BRANCHES)) as pool:
        return list(pool.map(lookup, BRANCHES))


def add_driver_versions(cards, releases):
    available = [entry for entry in releases if entry is not None]
    for card in cards:
        exact = card['device'], card['subvendor'], card['subdevice']
        generic = card['device'], '', ''
        matches = []
        model = None
        for metadata, products in available:
            label = products.get(exact) or products.get(generic)
            if not label:
                continue
            model = model or label
            matches.append(metadata)
        if model:
            card['name'] = model
        card['drivers'] = matches
    return {
        'cards': cards,
        'catalog': 'complete' if len(available) == len(BRANCHES) else 'partial' if available else 'unavailable',
    }


@router.get('/hardware')
def hardware():
    if platform.system() != 'FreeBSD':
        raise HTTPException(503, 'A leitura PCI está disponível no desktop do Tribo OS instalado em FreeBSD.')
    try:
        report = subprocess.check_output(
            ['/usr/sbin/pciconf', '-lv'], text=True, encoding='utf-8', errors='replace',
            stderr=subprocess.DEVNULL, timeout=4,
        )
    except (OSError, subprocess.SubprocessError):
        raise HTTPException(503, 'Não foi possível ler o inventário PCI deste computador.')
    cards = graphics_cards(report)
    architecture = platform.machine()
    if cards and architecture in ('amd64', 'x86_64'):
        data = add_driver_versions(cards, list_releases())
    else:
        for card in cards:
            card['drivers'] = []
        data = {'cards': cards, 'catalog': 'architecture' if cards else 'not_needed'}
    return {**data, 'kernel': platform.release(), 'arch': architecture}



@router.get('/pacote-instalado')
def installed_driver():
    if platform.system() != 'FreeBSD':
        return {'version': None, 'linux_enable': None}
    try:
        setting = subprocess.run(['/usr/sbin/sysrc', '-n', 'linux_enable'],
                                 capture_output=True, text=True, timeout=2, check=True)
        value = setting.stdout.strip().upper()
        linux_enable = value if value in ('YES', 'NO') else None
    except (OSError, subprocess.SubprocessError):
        linux_enable = None
    try:
        result = subprocess.run(
            ['/usr/local/sbin/pkg', 'query', '%v', 'nvidia-driver'],
            capture_output=True, text=True, timeout=4,
        )
    except (OSError, subprocess.SubprocessError):
        return {'version': None, 'linux_enable': linux_enable}
    version = result.stdout.strip()
    if result.returncode != 0 or not re.fullmatch(r'[0-9][0-9A-Za-z._,+-]{0,50}', version):
        return {'version': None, 'linux_enable': linux_enable}
    video = 'unknown'
    try:
        module = subprocess.run(['/sbin/kldstat', '-q', '-n', 'nvidia.ko'], timeout=2)
        video = 'installed'
        if module.returncode == 0:
            video = 'loaded'
            server = subprocess.run(['/usr/bin/pgrep', '-x', 'Xorg'], capture_output=True, timeout=2)
            if server.returncode == 0:
                with Path('/tmp/saci-xorg.log').open() as log:
                    if any(re.search(r'\bNVIDIA\(\d+\): NVIDIA GPU\b', line) for line in log):
                        video = 'active'
    except (OSError, UnicodeError, subprocess.SubprocessError):
        pass
    return {'version': version, 'linux_enable': linux_enable, 'video': video}
