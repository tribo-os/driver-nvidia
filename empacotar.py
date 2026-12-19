"""Monta o ZIP da Loja e gera sua ficha de catálogo."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parent
FILES = ('LICENSE', 'index.html', 'app.css', 'app.js', 'icon.svg', 'produto.json', 'tribo.json',
         'paje.json', 'requirements.txt', 'servidor/hardware.py')


def build_package():
    manifest = json.loads((ROOT / 'tribo.json').read_text(encoding='utf-8'))
    archive = io.BytesIO()
    with ZipFile(archive, 'w') as zip_file:
        for name in FILES:
            member = ZipInfo(name)
            member.compress_type = ZIP_DEFLATED
            member.external_attr = 0o100644 << 16
            zip_file.writestr(member, (ROOT / name).read_bytes())
    payload = archive.getvalue()
    sha256 = hashlib.sha256(payload).hexdigest()
    package = Path('pacotes') / f"{manifest['id']}-{sha256}.zip"
    return manifest, package, payload, sha256


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--catalogo', action='store_true', help='imprime a ficha da versão já registrada no Git')
    args = parser.parse_args()
    manifest, package, payload, sha256 = build_package()
    if args.catalogo:
        commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
        registered = subprocess.run(
            ['git', 'show', f'{commit}:{package.as_posix()}'], cwd=ROOT, capture_output=True,
        )
        if registered.returncode or registered.stdout != payload:
            parser.error('inclua o ZIP gerado no commit antes de emitir a ficha')
        entry = manifest | {'repositorio': 'tribo-os/driver-nvidia', 'commit': commit, 'sha256': sha256}
        print(json.dumps(entry, ensure_ascii=False, indent=2))
    else:
        (ROOT / package).parent.mkdir(exist_ok=True)
        (ROOT / package).write_bytes(payload)
        print(package)


if __name__ == '__main__':
    main()
