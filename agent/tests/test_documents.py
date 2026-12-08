import os
import stat
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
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

    def test_regular_files_ignore_link_count_and_cloud_attribute(self):
        path=Path("normal.md")
        for links in (0,1,2,10):
            for attributes,tag in ((0,0),(0x400,0x9000001A)):
                info=SimpleNamespace(st_mode=stat.S_IFREG,st_nlink=links,
                                     st_file_attributes=attributes,st_reparse_tag=tag)
                documents.check_path_info(path,info)
        # The count may be absent on unusual filesystem metadata.
        documents.check_path_info(path,SimpleNamespace(st_mode=stat.S_IFREG))

    def test_name_surrogate_and_nonregular_files_rejected(self):
        for mode,tag in ((stat.S_IFLNK,0),(stat.S_IFDIR,0xA0000003),
                         (stat.S_IFREG,0xA000000C),(stat.S_IFIFO,0)):
            info=SimpleNamespace(st_mode=mode,st_reparse_tag=tag)
            with self.assertRaises(DocumentError):
                documents.check_path_info(Path("redirect"),info)

    def test_real_hard_links_inside_documents_are_ordinary_files(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            original=root/"original.md";original.write_text("original",encoding="utf-8")
            alias=root/"alias.md"
            try: os.link(original,alias)
            except OSError as error: self.skipTest(str(error))
            def run(**a): return call(a,lambda p:root/p,root)
            info=run(op="stat",path="alias.md")
            self.assertEqual(run(op="read",path="alias.md")["text"],"original")
            new=run(op="write",path="alias.md",mode="replace",text="new",expected_version=info["version"])
            self.assertEqual(run(op="read",path="alias.md")["text"],"new")
            self.assertEqual(original.read_text(encoding="utf-8"),"original")
            run(op="delete",path="alias.md",expected_version=new["version"])
            self.assertTrue(original.exists())

    def test_outside_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            parent=Path(d);root=parent/"Documents";root.mkdir()
            outside=parent/"outside.md";outside.write_text("outside",encoding="utf-8")
            try: (root/"redirect.md").symlink_to(outside)
            except OSError as error: self.skipTest(str(error))
            with self.assertRaises(DocumentError):
                call({"op":"read","path":"redirect.md"},lambda p:root/p,root)
            self.assertEqual(outside.read_text(encoding="utf-8"),"outside")

    def test_repeated_operations_and_stale_version(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            def run(**a): return call(a,lambda p:root/p,root)
            path="repeated.md"
            created=run(op="write",path=path,text="first\nsecond\n")
            rev=created["version"]
            for _ in range(20):
                self.assertEqual(run(op="stat",path=path)["version"],rev)
                self.assertEqual(run(op="read",path=path)["text"],"first\nsecond\n")
                self.assertEqual(run(op="search",query=path)["items"],[{"path":path}])
            updated=run(op="write",path=path,mode="patch",start_line=2,line_count=1,
                        text="updated\n",expected_version=rev)
            self.assertEqual(run(op="read",path=path)["text"],"first\nupdated\n")
            with self.assertRaises(DocumentError) as stale:
                run(op="delete",path=path,expected_version=rev)
            self.assertEqual(stale.exception.code,"DOCUMENTS_CONFLICT")
            self.assertTrue(run(op="delete",path=path,expected_version=updated["version"])["deleted"])
            self.assertFalse((root/path).exists())
