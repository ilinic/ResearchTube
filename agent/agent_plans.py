"""Shared skills and named memory. Legacy plan data remains on disk, but plan execution is removed."""
import json
import re
import time

PREFIX = "-- RT_AGENT_PLAN_V1\n"
READS = frozenset(("skill_list","skill_read","skill_history","memory_get"))
WRITES = frozenset(("skill_create","skill_update","memory_set"))
PRIVATE_READS = frozenset()
PRIVATE_WRITES = frozenset()
MAX_SAFE = 9007199254740991

def ensure(con):
    for sql in (
        """CREATE TABLE IF NOT EXISTS _rt_internal_skills (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT NOT NULL,
        content TEXT NOT NULL, owner_chat_id TEXT, version INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS _rt_internal_skill_versions (
        skill_id INTEGER NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
        content TEXT NOT NULL, editor_chat_id TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY(skill_id,version))""",
        """CREATE TABLE IF NOT EXISTS _rt_internal_named_memory (
        key TEXT PRIMARY KEY, content TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL)"""
    ):
        con.execute(sql)

def bad(message):
    # Imported lazily to avoid a cycle with the shared outbox.
    try:
        from .scheduled_memory import fail
    except ImportError:
        from scheduled_memory import fail
    fail("PLAN_INVALID",message)

def conflict(message):
    try:
        from .scheduled_memory import fail
    except ImportError:
        from scheduled_memory import fail
    fail("PLAN_CONFLICT",message)

def now():
    return int(time.time()*1000)

def integer(v, minimum=0, maximum=MAX_SAFE):
    if type(v) is not int or not minimum<=v<=maximum:
        bad("Expected an integer in the supported range.")
    return v

def text(v, size=16000, required=False):
    if not isinstance(v,str) or len(v.encode("utf-8"))>size or required and not v.strip():
        bad("Invalid or oversized text; nothing was truncated.")
    return v

def row(con,sql,args=()):
    cur=con.execute(sql,args)
    v=cur.fetchone()
    return dict(zip((d[0] for d in cur.description),v)) if v is not None else None

def rows(con,sql,args=()):
    cur=con.execute(sql,args)
    names=[d[0] for d in cur.description]
    return [dict(zip(names,v)) for v in cur]

def page(items,limit,offset):
    # Page size is a transport limit only; the underlying queues have no item count limit.
    result=[]
    used=0
    for item in items:
        n=len(json.dumps(item,ensure_ascii=False).encode("utf-8"))
        if len(result)>=limit or result and used+n>80000:
            break
        result.append(item);used+=n
    return {"items":result,"next_offset":offset+len(result) if len(items)>len(result) else None}

def read(con,name,a):
    limit=integer(a.get("limit",10),1,100)
    offset=integer(a.get("offset",0))
    if name=="memory_get":
        key=text(a.get("key"),200,True)
        item=row(con,"SELECT * FROM _rt_internal_named_memory WHERE key=?",(key,))
        if item and a.get("known_version") is not None and integer(a["known_version"])==item["version"]:
            return {"key":key,"version":item["version"],"unchanged":True}
        return item if item else {"key":key,"version":0,"content":None}
    if name=="skill_list":
        q=text(a.get("query",""),512)
        return page(rows(con,"SELECT id,name,description,owner_chat_id,version,created_at,updated_at FROM _rt_internal_skills WHERE instr(lower(name||' '||description),lower(?))>0 OR ?='' ORDER BY id LIMIT ? OFFSET ?",(q,q,limit+1,offset)),limit,offset)
    if name=="skill_read":
        i=integer(a.get("id"),1)
        v=a.get("version")
        skill=row(con,"SELECT * FROM _rt_internal_skills WHERE id=?",(i,)) if v is None else row(con,"SELECT * FROM _rt_internal_skill_versions WHERE skill_id=? AND version=?",(i,integer(v,1)))
        known=a.get("known_version")
        if known is not None and skill and integer(known,1)==skill["version"]:
            return {"unchanged":True,"id":i,"version":skill["version"]}
        return {"skill":skill}
    if name=="skill_history":
        return page(rows(con,"SELECT skill_id,version,name,description,editor_chat_id,updated_at FROM _rt_internal_skill_versions WHERE skill_id=? ORDER BY version DESC LIMIT ? OFFSET ?",(integer(a.get("id"),1),limit+1,offset)),limit,offset)
    bad("Unknown read tool.")

def encode(name,a):
    if name not in WRITES|PRIVATE_WRITES or not isinstance(a,dict):
        bad("Unknown plan mutation.")
    try:
        payload=PREFIX+json.dumps([name,a],ensure_ascii=False,sort_keys=True,separators=(",",":"),allow_nan=False)
        size=len(payload.encode("utf-8"))
    except (ValueError,TypeError,UnicodeError):
        bad("Invalid plan mutation payload.")
    if size>32768: bad("Mutation exceeds 32 KiB; split the batch.")
    return payload

def decode(payload):
    try:
        name,a=json.loads(payload[len(PREFIX):])
    except (ValueError,TypeError):
        bad("Invalid plan payload.")
    if encode(name,a)!=payload: bad("Invalid plan payload.")
    return name,a

def mutate(con,name,a,operation_id):
    ensure(con)
    t=now()
    if name in ("skill_create","skill_update"):
        actor=a.get("actor")
        if actor is not None: text(actor,128,True)
        if name=="skill_create":
            n=text(a.get("name"),200,True);d=text(a.get("description",""),2000);body=text(a.get("content"),16000,True)
            i=con.execute("INSERT INTO _rt_internal_skills(name,description,content,owner_chat_id,version,created_at,updated_at) VALUES(?,?,?,?,1,?,?)",(n,d,body,actor,t,t)).lastrowid
            v=1
        else:
            i=integer(a.get("id"),1)
            s=row(con,"SELECT * FROM _rt_internal_skills WHERE id=?",(i,))
            if not s or s["version"]!=integer(a.get("expected_version"),1): conflict("Skill changed; read and merge before updating.")
            n=text(a.get("name",s["name"]),200,True);d=text(a.get("description",s["description"]),2000);body=text(a.get("content",s["content"]),16000,True)
            v=s["version"]+1
            con.execute("UPDATE _rt_internal_skills SET name=?,description=?,content=?,version=?,updated_at=? WHERE id=?",(n,d,body,v,t,i))
        con.execute("INSERT INTO _rt_internal_skill_versions VALUES(?,?,?,?,?,?,?)",(i,v,n,d,body,actor,t))
        return {"id":i,"version":v}
    if name=="memory_set":
        key=text(a.get("key"),200,True)
        content=text(a.get("content"),16000)
        old=row(con,"SELECT version FROM _rt_internal_named_memory WHERE key=?",(key,))
        version=old["version"] if old else 0
        if version!=integer(a.get("expected_version")):
            conflict("Named memory changed; reread before updating.")
        con.execute("INSERT INTO _rt_internal_named_memory VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET content=excluded.content,version=excluded.version,updated_at=excluded.updated_at",(key,content,version+1,t))
        return {"key":key,"version":version+1}
    bad("Unknown core mutation.")
