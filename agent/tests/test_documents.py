import os
import stat
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from agent import documents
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

    def test_create_stat_search_read_delete(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            def run(**a): return call(a,lambda p:root/p,root)
            path="regression.md"
            created=run(op="write",path=path,text="first\nsecond\n")
            self.assertEqual(run(op="stat",path=path)["version"],created["version"])
            self.assertEqual(run(op="search",query=path)["items"],[{"path":path}])
            self.assertEqual(run(op="read",path=path)["text"],"first\nsecond\n")
            self.assertTrue(run(op="delete",path=path,expected_version=created["version"])["deleted"])
            self.assertFalse((root/path).exists())

    def test_windows_zero_link_count_checks_handle(self):
        path=Path("normal.md")
        info=SimpleNamespace(st_mode=stat.S_IFREG,st_nlink=0,st_file_attributes=0)
        with patch.object(documents,"_WINDOWS",True), patch.object(documents,"windows_link_count",return_value=1) as native:
            documents.check_path_info(path,info)
            native.assert_called_once_with(path)
        for links in (0,2):
            with patch.object(documents,"_WINDOWS",True), patch.object(documents,"windows_link_count",return_value=links):
                with self.assertRaises(DocumentError):
                    documents.check_path_info(path,info)
        with patch.object(documents,"_WINDOWS",True), patch.object(documents,"windows_link_count") as native:
            info.st_file_attributes=0x400
            with self.assertRaises(DocumentError):
                documents.check_path_info(path,info)
            native.assert_not_called()
        info.st_file_attributes=0
        with patch.object(documents,"_WINDOWS",False):
            with self.assertRaises(DocumentError):
                documents.check_path_info(path,info)

    def test_real_hard_links_are_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            parent=Path(d);root=parent/"Documents";root.mkdir()
            outside=parent/"outside.md";outside.write_text("outside",encoding="utf-8")
            inside=root/"linked.md"
            try: os.link(outside,inside)
            except OSError as error: self.skipTest(str(error))
            with self.assertRaises(DocumentError):
                call({"op":"read","path":"linked.md"},lambda p:root/p,root)
            self.assertEqual(outside.read_text(encoding="utf-8"),"outside")

    @unittest.skipUnless(os.name=="nt","native Windows metadata")
    def test_native_windows_handle_link_count(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);file=root/"regular.md";file.write_text("test",encoding="utf-8")
            self.assertEqual(documents.windows_link_count(file),1)
            try: os.link(file,root/"second.md")
            except OSError as error: self.skipTest(str(error))
            self.assertEqual(documents.windows_link_count(file),2)
