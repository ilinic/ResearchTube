"""Bounded local command execution and HTTPS calls from Documents."""
import ipaddress
import os
import re
import signal
import socket
import subprocess
import threading
import time
import uuid
from urllib import error, request, parse

try:
    from . import documents
except ImportError:
    import documents

LOCK = threading.RLock()
TASKS = {}
MAX_TASKS = 100
MAX_RUNNING = 8
MAX_BUFFER = 65536
MAX_REPLY = 12000
SECRET_NAME = re.compile(r"token|secret|password|passwd|api.?key|credential|private.?key", re.I)
TEMPLATE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")

def fail(code, message):
    documents.fail(code, message)

def limit(config, name, default, maximum):
    v = config.get(name, default)
    if type(v) is not int or not 1 <= v <= maximum:
        fail("DOCUMENTS_CONFIG_INVALID", "Invalid execution timeout configuration.")
    return v

def cwd_for(args):
    path = documents.checked(documents.documents_root(), args.get("cwd", ""), allow_root=True)
    if not path.is_dir():
        fail("DOCUMENTS_NOT_FOUND", "Working directory does not exist.")
    return path

def local_values(cwd):
    values = dict(os.environ)
    path = cwd / ".env"
    if path.is_file():
        documents.check_path_info(path, path.lstat())
        if path.stat().st_size > 65536:
            fail("DOCUMENTS_LIMIT", "Local .env exceeds 64 KiB.")
        for line in path.read_text(encoding="utf-8").splitlines():
            match = re.fullmatch(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*", line)
            if match:
                key, value = match.groups()
                if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
                    value = value[1:-1]
                values.setdefault(key, value)
    return values

def secrets_for(values):
    return sorted({v for k, v in values.items() if v and SECRET_NAME.search(k)}, key=len, reverse=True)

def redact(text, secrets):
    for secret in sorted(set(secrets),key=len,reverse=True):
        text = text.replace(secret, "***")
    return re.sub(r"(?i)\bBearer\s+[^\s,;\"']+", "Bearer ***", text)

class Buffer:
    def __init__(self):
        self.text = ""
        self.base = 0

    def add(self, value):
        self.text += value
        if len(self.text) > MAX_BUFFER:
            drop = len(self.text) - MAX_BUFFER
            self.text = self.text[drop:]
            self.base += drop

    def read(self, offset):
        end = self.base + len(self.text)
        if offset > end:
            fail("DOCUMENTS_INVALID_CURSOR", "Output cursor is beyond current output.")
        start = max(self.base, offset)
        out = self.text[start-self.base:start-self.base+MAX_REPLY]
        return out, start+len(out), offset < self.base or start+len(out) < end

class Task:
    def __init__(self):
        self.id = uuid.uuid4().hex
        self.state = "starting"
        self.code = None
        self.start = time.monotonic()
        self.end = None
        self.cancel = threading.Event()
        self.out = Buffer()
        self.err = Buffer()
        self.thread = None

    def snapshot(self):
        return {"task_id":self.id,"state":self.state,"exit_code":self.code,
                "duration_ms":int(((self.end or time.monotonic())-self.start)*1000),
                "pollIntervalMs":1000,"progressPercent":100 if self.end is not None else 0}

def drain(stream, buffer, secrets):
    pending = bytearray()
    discard = False
    try:
        while True:
            chunk = stream.read1(4096)
            if not chunk:
                break
            for i, piece in enumerate(chunk.split(b"\n")):
                ended = i < chunk.count(b"\n")
                if not discard:
                    pending.extend(piece)
                    if len(pending) > MAX_BUFFER:
                        discard = True
                        pending.clear()
                if ended:
                    value = "[oversized output line omitted]\n" if discard else redact(pending.decode("utf-8","replace"),secrets)+"\n"
                    with LOCK:
                        buffer.add(value)
                    pending.clear()
                    discard = False
        if pending or discard:
            with LOCK:
                buffer.add("[oversized output line omitted]\n" if discard else redact(pending.decode("utf-8","replace"),secrets))
    except (OSError, ValueError):
        pass
    finally:
        stream.close()

def kill_tree(proc):
    if os.name != "nt":
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    else:
        try:
            import psutil
            parent = psutil.Process(proc.pid)
            for child in parent.children(recursive=True):
                try:
                    child.kill()
                except psutil.Error:
                    pass
            parent.kill()
        except Exception:
            if proc.poll() is None:
                proc.kill()

def run(task, command, cwd, env, secrets, timeout):
    proc = None
    readers = []
    state = "failed"
    try:
        if task.cancel.is_set():
            state = "cancelled"
            return
        kwargs = {"creationflags":subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session":True}
        proc = subprocess.Popen(command, shell=True, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kwargs)
        with LOCK:
            task.state = "running"
        for stream, buffer in ((proc.stdout,task.out),(proc.stderr,task.err)):
            worker = threading.Thread(target=drain,args=(stream,buffer,secrets),daemon=True)
            readers.append(worker)
            worker.start()
        while proc.poll() is None:
            if task.cancel.wait(0.1):
                state = "cancelled"
                kill_tree(proc)
                break
            if time.monotonic()-task.start >= timeout:
                state = "timed_out"
                kill_tree(proc)
                break
        else:
            state = "completed" if proc.returncode == 0 else "failed"
        proc.wait(timeout=5)
        for worker in readers:
            worker.join(timeout=1)
    except Exception:
        if proc is not None and proc.poll() is None:
            try:
                kill_tree(proc)
                proc.wait(timeout=5)
            except Exception:
                pass
        with LOCK:
            task.err.add("Local command could not start or finish cleanly.\n")
    finally:
        with LOCK:
            task.code = proc.poll() if proc is not None else None
            task.state = state
            task.end = time.monotonic()

def command_call(args, config):
    op = args.get("op","start")
    if op == "start":
        command = args.get("command")
        if not isinstance(command,str) or not command.strip():
            fail("INVALID_ARGUMENT","start requires command.")
        cwd = cwd_for(args)
        env = local_values(cwd)
        env.update(args.get("env",{}))
        env["PYTHONIOENCODING"] = "utf-8"
        timeout = min(args.get("timeout_sec",600),limit(config,"documentsCommandMaxSeconds",86400,86400))
        task = Task()
        with LOCK:
            if sum(t.end is None for t in TASKS.values()) >= MAX_RUNNING:
                fail("DOCUMENTS_BUSY","Too many running commands.")
            while len(TASKS) >= MAX_TASKS:
                oldest = next((k for k,t in TASKS.items() if t.end is not None),None)
                if oldest is None:
                    fail("DOCUMENTS_BUSY","Command history is full.")
                del TASKS[oldest]
            TASKS[task.id] = task
            task.thread = threading.Thread(target=run,args=(task,command,cwd,env,secrets_for(env),timeout),daemon=True)
            task.thread.start()
            return task.snapshot()
    with LOCK:
        if op == "list":
            return {"tasks":[t.snapshot() for t in TASKS.values()]}
        task = TASKS.get(args.get("task_id"))
        if task is None:
            fail("DOCUMENTS_TASK_NOT_FOUND","Command task not found; it may have expired or the Agent restarted.")
        if op == "cancel":
            task.cancel.set()
        result = task.snapshot()
        if op == "output":
            stdout, onext, otr = task.out.read(args.get("stdout_offset",0))
            stderr, enext, etr = task.err.read(args.get("stderr_offset",0))
            result.update(stdout=stdout,stderr=stderr,stdout_next=onext,stderr_next=enext,truncated=otr or etr)
        elif op not in ("status","cancel"):
            fail("INVALID_ARGUMENT","Unknown command operation.")
        return result

def shutdown():
    with LOCK:
        tasks = [t for t in TASKS.values() if t.end is None]
        for task in tasks:
            task.cancel.set()
    for task in tasks:
        task.thread.join(timeout=8)

class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def http_call(args, config):
    url = args["url"]
    try:
        parsed = parse.urlsplit(url)
        host = parsed.hostname
        port = parsed.port or 443
    except ValueError:
        fail("INVALID_ARGUMENT","Invalid HTTPS URL.")
    if parsed.scheme != "https" or not host or parsed.username or parsed.password or parsed.fragment:
        fail("INVALID_ARGUMENT","Use an HTTPS URL without userinfo or fragment.")
    allowed = config.get("documentsHttpAllowedHosts",[])
    if not isinstance(allowed,list) or any(not isinstance(x,str) for x in allowed):
        fail("DOCUMENTS_CONFIG_INVALID","Invalid HTTPS host allowlist.")
    if allowed and host.lower() not in {x.lower() for x in allowed}:
        fail("DOCUMENTS_HTTP_HOST_DENIED","Host is not in the configured allowlist.")
    try:
        addresses = socket.getaddrinfo(host,port,type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
            fail("DOCUMENTS_HTTP_HOST_DENIED","Only public HTTPS addresses are permitted.")
    except OSError:
        fail("DOCUMENTS_HTTP_FAILED","Unable to resolve HTTPS host.")
    method = args["method"]
    if (host == "runpod.io" or host.endswith(".runpod.io")) and method != "GET" and not args.get("confirmed"):
        import json
        try:
            query = json.loads(args.get("body","")).get("query","")
        except (ValueError, AttributeError):
            query = ""
        if method != "POST" or not isinstance(query,str) or not re.match(r"^\s*query\b",query) or re.search(r"\bmutation\b",query):
            fail("DOCUMENTS_CONFIRMATION_REQUIRED","Confirm the RunPod operation and cost with the user first.")
    values = local_values(cwd_for(args))
    secrets = secrets_for(values)
    headers = dict(args.get("headers",{}))
    for key, template in args.get("auth_env",{}).items():
        def resolve(match):
            value = values.get(match.group(1))
            if not value:
                fail("DOCUMENTS_SECRET_MISSING","Required local environment variable is missing.")
            secrets.append(value)
            return value
        if not TEMPLATE.search(template):
            fail("INVALID_ARGUMENT","auth_env requires a local variable template.")
        headers[key] = TEMPLATE.sub(resolve,template)
    for key,value in headers.items():
        if not re.fullmatch(r"[A-Za-z0-9_-]+",key) or "\r" in value or "\n" in value or key.lower() in ("host","content-length","transfer-encoding","proxy-authorization"):
            fail("INVALID_ARGUMENT","Invalid or reserved HTTP header.")
        if key.lower() in ("authorization","cookie","x-api-key") and key not in args.get("auth_env",{}):
            fail("INVALID_ARGUMENT","Use auth_env for authentication headers.")
    timeout = min(args.get("timeout_sec",10),limit(config,"documentsHttpMaxSeconds",15,15))
    payload = args.get("body")
    req = request.Request(url,data=payload.encode("utf-8") if payload is not None else None,headers=headers,method=method)
    opener = request.build_opener(request.ProxyHandler({}),NoRedirect())
    try:
        try:
            reply = opener.open(req,timeout=timeout)
        except error.HTTPError as response:
            reply = response
        with reply:
            raw = bytearray()
            deadline = time.monotonic()+timeout
            while len(raw) <= MAX_REPLY and time.monotonic() < deadline:
                chunk = reply.read1(min(4096,MAX_REPLY+1-len(raw)))
                if not chunk:
                    break
                raw.extend(chunk)
            truncated = len(raw)>MAX_REPLY or time.monotonic()>=deadline
            safe_headers = {k.lower():redact(v,secrets)[:8192] for k,v in reply.headers.items()
                            if k.lower() in ("content-type","content-length","date","retry-after","x-ratelimit-limit","x-ratelimit-remaining")}
            body = redact(bytes(raw).decode("utf-8","replace"),secrets)
            return {"status_code":reply.status,"response_headers":safe_headers,"body":body[:MAX_REPLY],"truncated":truncated or len(body)>MAX_REPLY}
    except (OSError, ValueError):
        fail("DOCUMENTS_HTTP_FAILED","HTTPS request failed or timed out; verify remote state before retrying.")
