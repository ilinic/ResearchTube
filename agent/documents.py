"""Fixed Documents root, bounded reads, and conflict-safe local file editing."""
import ctypes
import hashlib
import os
import re
import shutil
import stat
import tempfile
import threading
from pathlib import Path

_LOCK = threading.RLock()
_WINDOWS = os.name == "nt"
MAX_TEXT = 16 * 1024 * 1024
MAX_REPLY = 24 * 1024
MAX_COPY = 256 * 1024 * 1024
TEXT_EXTENSIONS = {".md",".txt",".json",".csv",".xml",".yaml",".yml",".html",".css",".js",".ts",".py",".java",".c",".cpp",".h",".ini",".log",".svg",".rst",".sql",".toml",".tex",".bat",".ps1",".sh"}
_RESERVED = re.compile(r"^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])$", re.I)

class DocumentError(Exception):
    def __init__(self, code, message, state="not_started"):
        super().__init__(message)
        self.code=code
        self.executionState=state

def fail(code,message):
    raise DocumentError(code,message)

def documents_root():
    if os.name=="nt":
        # CSIDL_PERSONAL resolves redirected/OneDrive Documents, not a guessed path.
        buffer=ctypes.create_unicode_buffer(32768)
        if ctypes.windll.shell32.SHGetFolderPathW(None,5,None,0,buffer)!=0 or not buffer.value:
            fail("DOCUMENTS_UNAVAILABLE","Windows Documents is unavailable.")
        root=Path(buffer.value)
    else:
        root=Path.home()/"Documents"
    if not root.is_dir():
        fail("DOCUMENTS_UNAVAILABLE","The Documents folder does not exist.")
    return root.resolve(strict=True)

def parts(path, allow_root=False):
    if path=="" and allow_root: return []
    if not isinstance(path,str) or not path or len(path)>1024:
        fail("DOCUMENTS_PATH_INVALID","Provide a Documents-relative path.")
    result=path.split("/")
    for component in result:
        if (not component or component in (".","..") or len(component)>255 or
            component[-1] in ". " or any(c in '<>:"\\|?*' or ord(c)<32 for c in component) or
            _RESERVED.fullmatch(component.split(".",1)[0])):
            fail("DOCUMENTS_PATH_INVALID","Absolute paths, traversal, and Windows special names are prohibited.")
    return result

def windows_link_count(path):
    """Obtain real link metadata when Windows' fast lstat returns zero."""
    from ctypes import wintypes

    class FileInformation(ctypes.Structure):
        _fields_ = [
            ("attributes", wintypes.DWORD),
            ("created", wintypes.FILETIME),
            ("accessed", wintypes.FILETIME),
            ("written", wintypes.FILETIME),
            ("volume", wintypes.DWORD),
            ("size_high", wintypes.DWORD),
            ("size_low", wintypes.DWORD),
            ("links", wintypes.DWORD),
            ("index_high", wintypes.DWORD),
            ("index_low", wintypes.DWORD),
        ]

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    create = kernel.CreateFileW
    create.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                       wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    create.restype = wintypes.HANDLE
    get_info = kernel.GetFileInformationByHandle
    get_info.argtypes = [wintypes.HANDLE, ctypes.POINTER(FileInformation)]
    get_info.restype = wintypes.BOOL
    close = kernel.CloseHandle
    close.argtypes = [wintypes.HANDLE]
    close.restype = wintypes.BOOL

    # Extended absolute paths support long Documents paths and redirected UNC roots.
    name = str(path.absolute())
    if not name.startswith("\\\\?\\"):
        name = "\\\\?\\UNC\\" + name[2:] if name.startswith("\\\\") else "\\\\?\\" + name
    # FILE_READ_ATTRIBUTES, share read/write/delete, OPEN_EXISTING,
    # FILE_FLAG_OPEN_REPARSE_POINT: never follow a final-component link.
    handle = create(name, 0x80, 0x7, None, 3, 0x00200000, None)
    if handle is None or handle == ctypes.c_void_p(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        info = FileInformation()
        if not get_info(handle, ctypes.byref(info)):
            raise ctypes.WinError(ctypes.get_last_error())
        if info.attributes & 0x400:
            fail("DOCUMENTS_REDIRECT", "Symbolic links, junctions and reparse points are not followed.")
        if info.attributes & 0x10:
            fail("DOCUMENTS_PATH_INVALID", "Only normal files and directories are supported.")
        return info.links
    finally:
        close(handle)


def check_path_info(path, info):
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
        fail("DOCUMENTS_REDIRECT", "Symbolic links, junctions and reparse points are not followed.")
    if stat.S_ISDIR(info.st_mode):
        return
    if not stat.S_ISREG(info.st_mode):
        fail("DOCUMENTS_PATH_INVALID", "Only normal files and directories are supported.")
    links = info.st_nlink
    if _WINDOWS and links == 0:
        links = windows_link_count(path)
    if links != 1:
        fail("DOCUMENTS_PATH_INVALID", "Files with multiple or unverifiable hard links are not supported.")


def checked(root,path,allow_root=False):
    current=root
    for name in parts(path,allow_root):
        current=current/name
        try:
            info=current.lstat()
        except FileNotFoundError:
            continue
        check_path_info(current, info)
    if not current.resolve(strict=False).is_relative_to(root):
        fail("DOCUMENTS_PATH_INVALID","Path escapes Documents.")
    return current

def fingerprint(file):
    h=hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b""):
            h.update(chunk)
    return h.hexdigest()

def version(file):
    if not file.is_file(): fail("DOCUMENTS_NOT_FOUND","Regular file not found.")
    if file.stat().st_size>MAX_COPY: fail("DOCUMENTS_LIMIT","File exceeds the versioning limit.")
    return fingerprint(file)

def expect(file,expected):
    if not isinstance(expected,str) or not re.fullmatch(r"[a-f0-9]{64}",expected):
        fail("DOCUMENTS_VERSION_REQUIRED","Read or stat the file and supply its version.")
    if version(file)!=expected:
        fail("DOCUMENTS_CONFLICT","File changed. Read it again before editing.")

def text_snapshot(file):
    if not file.is_file(): fail("DOCUMENTS_NOT_FOUND","Regular file not found.")
    with file.open("rb") as stream: data=stream.read(MAX_TEXT+1)
    if len(data)>MAX_TEXT: fail("DOCUMENTS_LIMIT","Text file is larger than 16 MiB.")
    try: value=data.decode("utf-8")
    except UnicodeError: fail("DOCUMENTS_NOT_TEXT","Not a UTF-8 text file; use binary transfer.")
    if "\x00" in value: fail("DOCUMENTS_NOT_TEXT","Not a UTF-8 text file.")
    return value,hashlib.sha256(data).hexdigest()

def publish(temp,destination,expected=None):
    # Same-filesystem atomic publication. New files never overwrite an existing name.
    if expected is None:
        if os.name=="nt": os.rename(temp,destination)
        else: os.link(temp,destination); temp.unlink()
    else:
        expect(destination,expected)
        os.replace(temp,destination)

def stage(destination,writer,expected=None):
    if not destination.parent.is_dir(): fail("DOCUMENTS_NOT_FOUND","Create the parent folder first.")
    fd,name=tempfile.mkstemp(prefix=".rt-",suffix=".tmp",dir=destination.parent)
    temp=Path(name)
    try:
        with os.fdopen(fd,"wb") as stream:
            writer(stream)
            stream.flush()
            os.fsync(stream.fileno())
        publish(temp,destination,expected)
    finally:
        temp.unlink(missing_ok=True)

def copy_file(source,destination):
    if not source.is_file(): fail("DOCUMENTS_NOT_FOUND","Source file not found.")
    if source.stat().st_size>MAX_COPY: fail("DOCUMENTS_LIMIT","Transfer exceeds 256 MiB.")
    def writer(stream):
        with source.open("rb") as incoming:
            remaining=MAX_COPY
            while True:
                chunk=incoming.read(1024*1024)
                if not chunk: break
                remaining-=len(chunk)
                if remaining<0: fail("DOCUMENTS_LIMIT","Transfer exceeds 256 MiB.")
                stream.write(chunk)
    stage(destination,writer)

def integer(args,key,default,minimum,maximum):
    n=args.get(key,default)
    if type(n) is not int or not minimum<=n<=maximum:
        fail("DOCUMENTS_ARGUMENT","Invalid "+key+".")
    return n

def describe(root,item,with_version=False):
    info=item.stat()
    result={"path":item.relative_to(root).as_posix() if item!=root else "",
            "type":"directory" if item.is_dir() else "file","size":info.st_size,
            "modified_ns":info.st_mtime_ns}
    if with_version and item.is_file(): result["version"]=version(item)
    return result

def read_text(args,file):
    value,rev=text_snapshot(file)
    if args.get("known_version")==rev: return {"version":rev,"unchanged":True}
    lines=value.splitlines(keepends=True)
    start=integer(args,"start_line",1,1,10_000_000)
    count=integer(args,"line_count",200,1,2000)
    result=[]; used=0
    for line in lines[start-1:start-1+count]:
        size=len(line.encode("utf-8"))
        if used+size>MAX_REPLY:
            if not result: fail("DOCUMENTS_LIMIT","A single line exceeds the read budget.")
            break
        result.append(line); used+=size
    next_line=start+len(result)
    return {"path":args["path"],"version":rev,"text":"".join(result),"start_line":start,
            "total_lines":len(lines),"next_line":next_line if next_line<=len(lines) else None}

def write_text(args,file):
    mode=args.get("mode","create")
    content=args.get("text")
    if not isinstance(content,str) or len(content.encode("utf-8"))>MAX_REPLY:
        fail("DOCUMENTS_LIMIT","Provide at most 24 KiB of UTF-8 text per edit.")
    expected=args.get("expected_version")
    if mode=="create":
        if file.exists(): fail("DOCUMENTS_CONFLICT","File already exists.")
        if expected is not None: fail("DOCUMENTS_ARGUMENT","Creation does not accept expected_version.")
        value=content
    else:
        original,revision=text_snapshot(file)
        if expected!=revision: fail("DOCUMENTS_CONFLICT","File changed; read and supply the current version.")
        if mode=="replace": value=content
        elif mode=="append": value=original+content
        elif mode=="patch":
            lines=original.splitlines(keepends=True)
            first=integer(args,"start_line",1,1,len(lines)+1)
            count=integer(args,"line_count",0,0,len(lines)-first+1)
            value="".join(lines[:first-1])+content+"".join(lines[first-1+count:])
        else: fail("DOCUMENTS_ARGUMENT","Unknown write mode.")
    data=value.encode("utf-8")
    if len(data)>MAX_TEXT: fail("DOCUMENTS_LIMIT","Result exceeds 16 MiB.")
    stage(file,lambda stream:stream.write(data),expected)
    return {"path":args["path"],"version":hashlib.sha256(data).hexdigest(),"size":len(data)}

def search(root,folder,args):
    query=args.get("query")
    if not isinstance(query,str) or not query or len(query)>512: fail("DOCUMENTS_ARGUMENT","Provide a search query.")
    mode=args.get("mode","name")
    if mode not in ("name","content"): fail("DOCUMENTS_ARGUMENT","Search mode must be name or content.")
    limit=integer(args,"limit",50,1,100)
    offset=integer(args,"offset",0,0,100000)
    results=[]; matches=0; examined=0; scanned_bytes=0
    for current,dirs,files in os.walk(folder,followlinks=False):
        safe_dirs=[]
        for name in sorted(dirs,key=str.casefold):
            item=Path(current)/name
            try: checked(root,item.relative_to(root).as_posix())
            except (DocumentError,OSError): continue
            safe_dirs.append(name)
        dirs[:]=safe_dirs
        for name in sorted(files,key=str.casefold):
            examined+=1
            if examined>5000 or scanned_bytes>32*1024*1024:
                return {"items":results,"next_offset":None,"scan_limited":True}
            item=Path(current)/name
            rel=item.relative_to(root).as_posix()
            try:
                checked(root,rel)
                if mode=="name":
                    hits=[{"path":rel}] if query.casefold() in name.casefold() else []
                elif item.suffix.lower() in TEXT_EXTENSIONS and item.stat().st_size<=1024*1024:
                    scanned_bytes+=item.stat().st_size
                    value,_=text_snapshot(item)
                    hits=[{"path":rel,"line":i,"text":line[:300]} for i,line in enumerate(value.splitlines(),1) if query.casefold() in line.casefold()]
                else: continue
            except (DocumentError,OSError): continue
            for hit in hits:
                if matches>=offset:
                    if len(results)>=limit: return {"items":results,"next_offset":offset+len(results),"scan_limited":False}
                    results.append(hit)
                matches+=1
    return {"items":results,"next_offset":None,"scan_limited":False}

_ALLOWED={
 "list":{"path","limit","offset"},"stat":{"path"},"read":{"path","start_line","line_count","known_version"},
 "write":{"path","mode","text","expected_version","start_line","line_count"},
 "search":{"path","query","mode","limit","offset"},"mkdir":{"path"},
 "move":{"path","destination","expected_version"},"copy":{"path","destination"},
 "delete":{"path","expected_version"},"import":{"path","workspacePath"},"export":{"path","workspacePath"}
}

def call(args,workspace_resolve,root=None):
    op=args.get("op")
    if op not in _ALLOWED or set(args)-(_ALLOWED[op]|{"op"}):
        fail("DOCUMENTS_ARGUMENT","Invalid documents operation or fields.")
    root=Path(root).resolve(strict=True) if root is not None else documents_root()
    with _LOCK:
        try:
            logical=args.get("path","")
            item=checked(root,logical,op in ("list","search","stat"))
            if op=="list":
                if not item.is_dir(): fail("DOCUMENTS_NOT_FOUND","Directory not found.")
                offset=integer(args,"offset",0,0,100000)
                limit=integer(args,"limit",50,1,100)
                candidates=[]
                for p in sorted(item.iterdir(),key=lambda p:(not p.is_dir(),p.name.casefold(),p.name)):
                    try: checked(root,p.relative_to(root).as_posix())
                    except (DocumentError,OSError): continue
                    candidates.append(p)
                selected=candidates[offset:offset+limit]
                return {"items":[describe(root,p) for p in selected],"next_offset":offset+len(selected) if offset+len(selected)<len(candidates) else None}
            if op=="stat": return describe(root,item,True)
            if op=="read": return read_text(args,item)
            if op=="write": return write_text(args,item)
            if op=="search":
                if not item.is_dir(): fail("DOCUMENTS_NOT_FOUND","Directory not found.")
                return search(root,item,args)
            if op=="mkdir":
                item.mkdir(parents=True,exist_ok=True)
                return {"path":logical,"created":True}
            if op in ("move","copy"):
                destination=checked(root,args.get("destination"))
                if destination.exists(): fail("DOCUMENTS_CONFLICT","Destination already exists.")
                if op=="copy": copy_file(item,destination)
                else:
                    if item.is_file(): expect(item,args.get("expected_version"))
                    item.rename(destination)
                return {"path":args["destination"]}
            if op=="delete":
                if item.is_dir(): item.rmdir() # Never recursively erase a directory.
                else: expect(item,args.get("expected_version")); item.unlink()
                return {"path":logical,"deleted":True}
            if op in ("import","export"):
                if not isinstance(args.get("workspacePath"),str): fail("DOCUMENTS_ARGUMENT","Supply workspacePath.")
                other=workspace_resolve(args["workspacePath"])
                if op=="import": copy_file(other,item)
                else: copy_file(item,other)
                return {"path":logical,"workspacePath":args["workspacePath"]}
        except FileExistsError: fail("DOCUMENTS_CONFLICT","Destination already exists.")
        except FileNotFoundError: fail("DOCUMENTS_NOT_FOUND","Path does not exist.")
        except PermissionError: fail("DOCUMENTS_ACCESS_DENIED","Windows denied access to the path.")
        except OSError: fail("DOCUMENTS_IO","File operation failed; inspect the current file state.")
