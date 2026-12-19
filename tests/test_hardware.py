import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import FastAPI
from fastapi.testclient import TestClient
from servidor import hardware

PCI = """vgapci0@pci0:0:2:0: class=0x030000 vendor=0x8086 device=0x46a6
    device = 'Intel GPU'
vgapci1@pci0:1:0:0: class=0x030000 vendor=0x10de device=0x2503 subvendor=0x1043 subdevice=0x8812
    device = 'GA106'
none0@pci0:1:0:1: class=0x040300 vendor=0x10de device=0x228e
    device = 'NVIDIA Audio'
none1@pci0:2:0:0: class=0x030200 chip=0x1e3010de card=0x129e1028
    device = 'Quadro'
"""


class HardwareTest(unittest.TestCase):
    def test_detects_nvidia_graphics_and_subsystem(self):
        cards = hardware.graphics_cards(PCI)
        self.assertEqual([card['name'] for card in cards], ['GA106', 'Quadro'])
        self.assertEqual([card['device'] for card in cards], ['2503', '1e30'])
        self.assertEqual([card['subvendor'] for card in cards], ['1043', '1028'])
        self.assertEqual([card['subdevice'] for card in cards], ['8812', '129e'])

    def test_excludes_legacy_appendix_and_honors_subsystem(self):
        parser = hardware.SupportedChips()
        parser.feed("""<table>
          <tr><td>Nome genérico</td><td>0x2503</td><td></td></tr>
          <tr><td>Modelo específico</td><td>2503 1043 8812</td><td></td></tr>
          <tr><td>Outro subsistema</td><td>1e30 1234 5678</td><td></td></tr>
          </table><p><a id="legacy_580.xx"></a></p><table>
          <tr><td>Legado</td><td>1e30</td><td></td></tr></table>""")
        cards = hardware.graphics_cards(PCI)
        result = hardware.add_driver_versions(cards, [({'version':'620.85.02'}, parser.products), None])
        self.assertEqual(result['catalog'], 'partial')
        self.assertEqual(cards[0]['name'], 'Modelo específico')
        self.assertEqual(cards[0]['drivers'], [{'version':'620.85.02'}])
        self.assertEqual(cards[1]['drivers'], [])

    def test_no_gpu_skips_compatibility_request(self):
        api = FastAPI()
        api.include_router(hardware.router)
        with TestClient(api) as client, patch.object(hardware.platform,'system',return_value='FreeBSD'),                 patch.object(hardware.subprocess,'check_output',return_value=PCI.splitlines()[0]) as command,                 patch.object(hardware,'list_releases') as releases:
            result = client.get('/hardware')
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.json()['cards'], [])
            releases.assert_not_called()
            self.assertEqual(command.call_args.args[0], ['/usr/sbin/pciconf', '-lv'])

    def test_catalog_failure_preserves_detected_card(self):
        cards = hardware.graphics_cards(PCI)
        result = hardware.add_driver_versions(cards, [None] * len(hardware.BRANCHES))
        self.assertEqual(result['catalog'], 'unavailable')
        self.assertEqual(cards[0]['name'], 'GA106')
        self.assertEqual(cards[0]['drivers'], [])
