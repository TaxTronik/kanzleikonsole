"""Tests fuer scripts/provision-signal-llm.py: Pins, Pruefsummen, Archiv, Tausch, Rueckweg.

Nur Standardbibliothek; laeuft ueber `pnpm test:signal-llm` in test:ops (Linux).
"""

from __future__ import annotations

import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest import mock


SCRIPT = Path(__file__).parents[1] / "provision-signal-llm.py"
SPEC = importlib.util.spec_from_file_location("provision_signal_llm", SCRIPT)
assert SPEC and SPEC.loader
llm = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(llm)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class Download(io.BytesIO):
    def __init__(self, data: bytes, status: int = 200, content_range: str = ""):
        super().__init__(data)
        self.status = status
        self.headers = {"Content-Range": content_range}


def legacy_install(root, model=b"model", engine=b"old engine"):
    (root / llm.MODEL_FILE).write_bytes(model)
    runtime = root / "runtime"
    runtime.mkdir()
    (runtime / "llama-server").write_bytes(engine)
    document = llm._manifest(llm._runtime_inventory(runtime))
    (root / "managed-llm.json").write_text(json.dumps(document))


def public_bytes(root):
    return tuple((root / p).read_bytes() for p in (llm.MODEL_FILE, "runtime/llama-server", "managed-llm.json"))


def setUpModule():
    # Wie im Signal-Image (Python 3.12). Aeltere Fassungen ohne PEP 706 scheiterten
    # erst beim Entpacken mit einer irrefuehrenden Meldung.
    if not hasattr(tarfile, "data_filter"):
        raise RuntimeError("python3 ohne tarfile-Filter (PEP 706); 3.10.12, 3.11.4 oder neuer noetig")


class ProvisionTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.tmp_path = Path(directory.name).resolve() / "ziel"
        self.tmp_path.mkdir()

    def setattr(self, target, name, value):
        patcher = mock.patch.object(target, name, value)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_artifacts_are_immutable_and_fully_pinned(self):
        assert llm.MODEL_REVISION == "865b82c2e7970d82e3731278c88c57ae7138359c"
        assert llm.MODEL_SIZE == 6_253_884_064
        assert len(llm.MODEL_SHA256) == 64
        assert llm.MODEL_REVISION in llm.MODEL_URL
        assert "/latest/" not in llm.MODEL_URL
        assert llm.LLAMA_CPP_RELEASE == "b9986"
        assert llm.ENGINE_SIZE == 15_846_818
        assert len(llm.ENGINE_SHA256) == 64
        assert f"/download/{llm.LLAMA_CPP_RELEASE}/" in llm.ENGINE_URL
        assert "/latest/" not in llm.ENGINE_URL

    def test_safe_extract_rejects_parent_traversal(self):
        archive = self.tmp_path / "unsafe.tar.gz"
        with tarfile.open(archive, "w:gz") as bundle:
            entry = tarfile.TarInfo("../escape")
            entry.size = 1
            bundle.addfile(entry, io.BytesIO(b"x"))

        with self.assertRaises(tarfile.TarError):
            llm._safe_extract(archive, self.tmp_path / "extract")
        assert not (self.tmp_path.parent / "escape").exists()

    def test_verify_checks_model_and_every_runtime_file(self):
        model_data = b"model"
        self.setattr(llm, "MODEL_SIZE", len(model_data))
        self.setattr(llm, "MODEL_SHA256", sha(model_data))

        (self.tmp_path / llm.MODEL_FILE).write_bytes(model_data)
        runtime = self.tmp_path / "runtime"
        runtime.mkdir()
        (runtime / "llama-server").write_bytes(b"binary")
        (runtime / "libllama.so").write_bytes(b"library")
        files = llm._runtime_inventory(runtime)
        self.setattr(llm, "ENGINE_INVENTORY_SHA256", llm._inventory_digest(files))
        document = {
            "schema": llm.SCHEMA,
            "backend": "cpu",
            "performance_bottleneck": True,
            "model": {
                "key": llm.MODEL_KEY,
                "revision": llm.MODEL_REVISION,
                "file": llm.MODEL_FILE,
                "size": llm.MODEL_SIZE,
                "sha256": llm.MODEL_SHA256,
            },
            "engine": {
                "release": llm.LLAMA_CPP_RELEASE,
                "archive": llm.ENGINE_FILE,
                "size": llm.ENGINE_SIZE,
                "sha256": llm.ENGINE_SHA256,
                "binary": "runtime/llama-server",
                "files": files,
            },
        }
        (self.tmp_path / "managed-llm.json").write_text(json.dumps(document), encoding="utf-8")

        assert llm.verify(self.tmp_path)
        (runtime / "libllama.so").write_bytes(b"tampered")
        assert not llm.verify(self.tmp_path)
        document["engine"]["files"] = llm._runtime_inventory(runtime)
        (self.tmp_path / "managed-llm.json").write_text(json.dumps(document))
        assert not llm.verify(self.tmp_path)

    def test_download_repairs_readonly_model_and_resumes_partial(self):
        target = self.tmp_path / "model.gguf"
        target.write_bytes(b"old!")
        target.chmod(0o444)
        ranges = []
        responses = iter([Download(b"ne"), Download(b"w!", 206, "bytes 2-3/4")])

        def request(req, timeout):
            ranges.append(req.get_header("Range"))
            return next(responses)

        self.setattr(llm.urllib.request, "urlopen", request)
        with self.assertRaisesRegex(llm.ProvisionError, "unvollstaendig"):
            llm._download_pinned("https://example.test/model", target, size=4, sha256=sha(b"new!"))
        assert target.read_bytes() == b"old!"
        llm._download_pinned("https://example.test/model", target, size=4, sha256=sha(b"new!"))
        assert target.read_bytes() == b"new!"
        assert not (self.tmp_path / "model.gguf.part").exists()
        assert ranges == [None, "bytes=2-"]

    def test_download_keeps_previous_model_on_oversize_or_bad_digest(self):
        target = self.tmp_path / "model.gguf"
        target.write_bytes(b"old!")
        responses = iter([Download(b"too large"), Download(b"bad!")])
        self.setattr(llm.urllib.request, "urlopen", lambda *a, **kw: next(responses))
        for reason in ["groesser", "Integritaetspruefung"]:
            with self.assertRaisesRegex(llm.ProvisionError, reason):
                llm._download_pinned("https://example.test/model", target, size=4, sha256=sha(b"new!"))
            assert target.read_bytes() == b"old!"

    def set_pins(self, *, model=b"model", engine=b"new engine"):
        self.setattr(llm, "MODEL_SIZE", len(model))
        self.setattr(llm, "MODEL_SHA256", sha(model))
        engine_archive = io.BytesIO()
        with tarfile.open(fileobj=engine_archive, mode="w:gz") as archive:
            entry = tarfile.TarInfo("llama-server")
            entry.size = len(engine)
            archive.addfile(entry, io.BytesIO(engine))
        payload = engine_archive.getvalue()
        self.setattr(llm, "ENGINE_SIZE", len(payload))
        self.setattr(llm, "ENGINE_SHA256", sha(payload))
        self.setattr(llm, "ENGINE_INVENTORY_SHA256", llm._inventory_digest({"llama-server": sha(engine)}))
        def download(req, timeout):
            return Download({llm.MODEL_URL: model, llm.ENGINE_URL: payload}[req.full_url])
        self.setattr(llm.urllib.request, "urlopen", download)
        self.setattr(llm, "_engine_smoke", lambda runtime: None)

    def test_provision_installs_new_pinned_engine_when_previous_inventory_matches(self):
        self.set_pins(engine=b"old engine")
        legacy_install(self.tmp_path)
        assert llm.verify(self.tmp_path)
        self.set_pins()
        model_inode = (self.tmp_path / llm.MODEL_FILE).stat().st_ino
        llm.provision(self.tmp_path)
        assert (self.tmp_path / "runtime/llama-server").read_bytes() == b"new engine"
        assert (self.tmp_path / llm.MODEL_FILE).stat().st_ino == model_inode
        assert llm.verify(self.tmp_path)

    def test_smoke_failure_keeps_previous_model_runtime_and_manifest_then_retries_offline(self):
        self.set_pins(model=b"old model", engine=b"old engine")
        legacy_install(self.tmp_path, model=b"old model")
        before = public_bytes(self.tmp_path)
        self.set_pins()
        def failed_smoke(runtime):
            assert runtime.parent.name == llm.CANDIDATE
            assert llm.verify(runtime.parent)
            assert public_bytes(self.tmp_path) == before
            raise llm.ProvisionError("smoke failed")
        self.setattr(llm, "_engine_smoke", failed_smoke)
        with self.assertRaisesRegex(llm.ProvisionError, "smoke failed"):
            llm.provision(self.tmp_path)
        assert public_bytes(self.tmp_path) == before
        assert not (self.tmp_path / llm.CURRENT).exists()
        self.setattr(llm.urllib.request, "urlopen", lambda *a, **kw: self.fail("unexpected download"))
        self.setattr(llm, "_engine_smoke", lambda runtime: None)
        llm.provision(self.tmp_path)
        assert public_bytes(self.tmp_path)[:2] == (b"model", b"new engine")
        assert llm.verify(self.tmp_path)
        assert public_bytes(self.tmp_path / llm.CANDIDATE) == before

    def test_migration_preserves_compose_paths_at_every_interruption(self):
        for interrupt_exchange in [1, 2, 3, 4]:
            with self.subTest(interrupt_exchange=interrupt_exchange):
                root = self.tmp_path / str(interrupt_exchange)
                root.mkdir()
                self.set_pins(model=b"old model", engine=b"old engine")
                legacy_install(root, model=b"old model")
                before = public_bytes(root)
                self.set_pins()
                exchange, calls = llm._exchange, []
                def interrupt(left, right):
                    calls.append(left)
                    if len(calls) == interrupt_exchange:
                        raise InterruptedError
                    exchange(left, right)
                self.setattr(llm, "_exchange", interrupt)
                with self.assertRaises(InterruptedError):
                    llm.provision(root)
                assert public_bytes(root) == before
                self.setattr(llm, "_exchange", exchange)
                llm.provision(root)
                assert llm.verify(root)

    def test_repeated_model_updates_reuse_two_slots(self):
        for version in range(4):
            self.set_pins(model=bytes([version]))
            llm.provision(self.tmp_path)
            assert llm.verify(self.tmp_path)
        models = [path for path in self.tmp_path.rglob("*.gguf") if not path.is_symlink()]
        assert sorted(path.read_bytes() for path in models) == [bytes([2]), bytes([3])]

    def test_compose_failure_restores_complete_previous_release_after_restart(self):
        self.set_pins(model=b"old model", engine=b"old engine")
        legacy_install(self.tmp_path, model=b"old model")
        before = public_bytes(self.tmp_path)
        self.set_pins()
        llm.provision(self.tmp_path)
        receipt = (self.tmp_path / llm.CURRENT / llm.PENDING).read_text().strip()
        llm.provision(self.tmp_path)  # Normal retry after interrupted deploy.
        with self.assertRaisesRegex(llm.ProvisionError, "gehoert nicht"):
            llm.provision(self.tmp_path, rollback="outdated")
        assert llm.verify(self.tmp_path)
        llm.provision(self.tmp_path, rollback=receipt)
        assert public_bytes(self.tmp_path) == before
        llm.provision(self.tmp_path)
        llm.provision(self.tmp_path, confirm=(self.tmp_path / llm.CURRENT / llm.PENDING).read_text().strip())
        with self.assertRaisesRegex(llm.ProvisionError, "gehoert nicht"):
            llm.provision(self.tmp_path, rollback=receipt)
        assert llm.verify(self.tmp_path)

    def test_rollback_rejects_damaged_previous_artifacts(self):
        self.set_pins(model=b"old model", engine=b"old engine")
        legacy_install(self.tmp_path, model=b"old model")
        self.set_pins()
        llm.provision(self.tmp_path)
        receipt = (self.tmp_path / llm.CURRENT / llm.PENDING).read_text().strip()
        (self.tmp_path / llm.CANDIDATE / "runtime/llama-server").write_bytes(b"damaged")
        with self.assertRaisesRegex(llm.ProvisionError, "unvollstaendig"):
            llm.provision(self.tmp_path, rollback=receipt)
        assert llm.verify(self.tmp_path)

    def test_interrupted_network_stream_can_resume(self):
        class Interrupted(Download):
            def read(self, n):
                if self.tell():
                    raise ConnectionResetError("disconnected")
                return super().read(n)

        responses = iter([Interrupted(b"first "), Download(b"part", 206, "bytes 6-9/10")])
        self.setattr(llm.urllib.request, "urlopen", lambda *a, **kw: next(responses))
        target = self.tmp_path / "model"
        kwargs = {"size": 10, "sha256": sha(b"first part")}
        with self.assertRaisesRegex(llm.ProvisionError, "unterbrochen"):
            llm._download_pinned("https://example.test/model", target, **kwargs)
        assert target.with_suffix(".part").read_bytes() == b"first "
        llm._download_pinned("https://example.test/model", target, **kwargs)
        assert target.read_bytes() == b"first part"

    def test_fresh_layout_resumes_legacy_partial_without_restarting_download(self):
        self.set_pins()
        legacy = self.tmp_path / (llm.MODEL_FILE + ".part")
        legacy.write_bytes(b"mod")
        original = llm.urllib.request.urlopen
        def download(req, timeout):
            if req.full_url == llm.MODEL_URL:
                assert req.get_header("Range") == "bytes=3-"
                return Download(b"el", 206, "bytes 3-4/5")
            return original(req, timeout)
        self.setattr(llm.urllib.request, "urlopen", download)
        llm.provision(self.tmp_path)
        assert llm.verify(self.tmp_path)
        assert not legacy.exists()


if __name__ == "__main__":
    unittest.main()
