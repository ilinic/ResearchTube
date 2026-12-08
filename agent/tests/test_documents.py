import tempfile
import unittest
from pathlib import Path
from agent.documents import call, DocumentError

class DocumentsTest(unittest.TestCase):
    def test_revision_and_paths(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)/"Documents";root.mkdir()
            media=Path(d)/"Workspace";media.mkdir()
            def run(**a): return call(a,lambda p:media/p,root)
            run(op="mkdir",path="project")
            a=run(op="write",path="project/plan.md",text="# A\none\n")
            b=run(op="write",path="project/plan.md",mode="patch",start_line=2,line_count=1,text="two\n",expected_version=a["version"])
            self.assertEqual(run(op="read",path="project/plan.md")["text"],"# A\ntwo\n")
            self.assertTrue(run(op="read",path="project/plan.md",known_version=b["version"])["unchanged"])
            with self.assertRaises(DocumentError):
                run(op="write",path="project/plan.md",mode="append",text="lost",expected_version=a["version"])
            with self.assertRaises(DocumentError): run(op="read",path="../outside")
            with self.assertRaises(DocumentError): run(op="write",path="project/CON.txt",text="no")
            self.assertEqual(run(op="search",path="project",mode="content",query="two")["items"][0]["line"],2)
            (media/"img.png").write_bytes(b"binary")
            run(op="import",path="project/image.png",workspacePath="img.png")
            run(op="export",path="project/image.png",workspacePath="copy.png")
            self.assertEqual((media/"copy.png").read_bytes(),b"binary")
            with self.assertRaises(DocumentError): run(op="delete",path="project")
