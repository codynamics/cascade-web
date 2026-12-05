"""CAS-1923: a non-dry-run monitor main() writes state/user_held_ids.json (the real two-tier
catalogue safety net). Any test module that runs main() must point USER_HELD_IDS_FILE at a temp
file; import setUpModule/tearDownModule from here to do that."""
import os
import tempfile
from unittest import mock

_tmp = None
_patch = None


def setUpModule():
    global _tmp, _patch
    _tmp = tempfile.TemporaryDirectory()
    _patch = mock.patch("monitor.__main__.USER_HELD_IDS_FILE", os.path.join(_tmp.name, "user_held_ids.json"))
    _patch.start()


def tearDownModule():
    _patch.stop()
    _tmp.cleanup()
