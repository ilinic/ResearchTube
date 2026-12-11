import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import documents_execution as execution

class DocumentsExecutionTests(unittest.TestCase):
    def test_buffer_cursors(self):
        b = execution.Buffer()
        b.add("abc")
        self.assertEqual(b.read(0), ("abc", 3, False))
        b.add("def")
        self.assertEqual(b.read(3), ("def", 6, False))

    def test_secret_redaction(self):
        self.assertEqual(execution.redact("secret123 Bearer other", ["secret123"]), "*** Bearer ***")

    def test_local_command(self):
        with tempfile.TemporaryDirectory() as root, patch.object(execution.documents,"documents_root",return_value=Path(root)):
            task = execution.command_call({"command":"echo researchtube"}, {})
            for _ in range(100):
                state = execution.command_call({"op":"status","task_id":task["task_id"]}, {})
                if state["state"] not in ("starting","running"):
                    break
                time.sleep(.05)
            out = execution.command_call({"op":"output","task_id":task["task_id"]}, {})
            self.assertEqual(out["exit_code"], 0)
            self.assertIn("researchtube", out["stdout"])

    def test_http_rejects_non_https(self):
        with self.assertRaises(execution.documents.DocumentError):
            execution.http_call({"method":"GET","url":"http://127.0.0.1/"},{})

if __name__ == "__main__":
    unittest.main()
