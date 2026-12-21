"""run_queue.py — the machine-wide queue for heavy local jobs: at most 2 Blenders and 1 browser job at once across every
project and session, and a job starts only when the machine has the RAM for it. One 16 GB GPU and 31 GB RAM: five
fixers' previews (4 render workers each), three qa runs, screenshots and two Blenders, a dozen headless Chromes, once took
~30 GB and froze the machine (2026-11-14); later that day two browser jobs beside a film render still overloaded it,
so one. Every Blender and every headless-Chrome tool goes through here.

  python -I run_queue.py blender --lane <who> -- <blender> -b [x.blend] --python y.py -- …
  python -I run_queue.py web --lane <who> -- node <skill>/scripts/snap.mjs <index.html> <outDir> "0-120:4" --sheet s
  python -I run_queue.py --status         each slot's holder (lane, PIDs, since, command), how many wait, free RAM
  options before the --: --lane <who> (shown to the others; default: the program's name) · --min-free-gb G (this call's
  RAM floor) · --max-workers N (web: the worker cap, at least 1, 2 by default; production.md Toolkit «Rules» keeps
  every render at 2, the 2K delivery included, so leave it unset)

  blender  2 slots, starts at >= 4 GB free RAM: every blender.exe (depth_relief.py, mannequin.py, projection/, shot
           scripts, test renders, stills)
  web      1 slot (CHIAKI_WEB_SLOTS=n makes it n: set it for every caller or for none, as each caller counts the slots
           itself), starts at >= 6 GB free RAM: anything that starts headless Chrome (snap.mjs, snap_clean.mjs,
           render_fast.mjs, qa.mjs, check_medals.mjs, compare.ps1, render.ps1); render_fast's --workers and
           render.ps1's -Workers (--workers=N, -Workers:N too) are capped at 2, and set to 2 when missing, without a
           value or not a number; the command's children get CHIAKI_MAX_WORKERS=2 (qa.mjs starts render_fast by itself)
First come, first served: each waiter holds a ticket, prints where it stands at once and every 5 minutes, and starts the
moment a slot frees and the RAM is there. The slot is held by this process; this process and everything the command
starts share a job object that dies with it, so stopping either one (both PIDs are printed at the start) frees the slot
and leaves no orphan Blender or Chrome; a dead holder's lock goes with it. Stop by PID, never taskkill /IM (the client's
own Blender or Chrome).
Run it from bash or Python, not through `powershell -File`, which can eat the command's flags (a lone program name is
refused); from bash, write paths with forward slashes (bash eats the backslashes of an unquoted C:\\…). The exit code
is the command's (a crash's 0xC0000005 included).
A command already inside a slot that queues the same kind again (CHIAKI_QUEUE_HELD, set for its children: the slot and
the holding queue PID) runs under its parent's slot, one such child at a time, instead of waiting for a second slot: no
deadlock, no doubling. A CHIAKI_QUEUE_HELD whose holder no longer holds that slot (stale, or inherited by mistake) is
ignored with a note, and the command queues as usual.

In Python (assets.py and fonts.py do this, so they run without the prefix; python -I keeps the script's folder off
sys.path, so load the file by its path):
  spec = importlib.util.spec_from_file_location("run_queue", "<skill>/scripts/run_queue.py")
  RQ = importlib.util.module_from_spec(spec); spec.loader.exec_module(RQ)
  with RQ.slot("blender", "G03 relief", say=log, where=project) as s:
      r = s.run(cmd)                    # CompletedProcess, text captured (timeout= as in subprocess.run, the command's
                                        # whole process tree killed past it); or s.popen(cmd)
One slot per Blender or browser the code starts: never one slot around a script that then starts several.

Lock files: %CHIAKI_QUEUE_DIR% if set, else "queue" in ~/.chiaki-video/config.json, else %PUBLIC%\\chiaki_queue (C:\\Users\\Public: every local account may write there,
so projects, sessions and sandboxed helpers share one queue): <dir>\\<kind>\\slot0.lock, slot0.who, wait\\*.tk. The
protocol (a 1-byte msvcrt lock at offset 0; tickets named by time_ns) is the MV project's gpu_run.py / web_run.py, but
sharing a queue takes the same folder and the same slot names: gpu_run.py takes this blender folder's slot0/slot1 and
its waiting line (2026-11-14), so the MV's Blenders count here; web_run.py keeps its own folder and slot (web0), so its
browser jobs share this queue only by calling run_queue.py.
"""
import atexit, ctypes, datetime, itertools, json, os, re, signal, subprocess, sys, tempfile, threading, time

WIN = sys.platform == "win32"
if WIN:
    import msvcrt
    from ctypes import wintypes
else:
    import fcntl


def _env_slots(name, default):
    """a slot count from the environment (at least 1; the default when unset or not a number)."""
    try:
        return max(1, int(os.environ.get(name, "").strip() or default))
    except ValueError:
        return default


KINDS = {"blender": {"slots": 2, "min_free_gb": 4.0},
         "web": {"slots": _env_slots("CHIAKI_WEB_SLOTS", 1), "min_free_gb": 6.0}}
MAX_WORKERS = 2          # render_fast / render.ps1 workers inside one web slot
POLL, REMIND, MEM_POLL, MEM_REMIND = 2, 300, 5, 60      # seconds
_seq = itertools.count()


def configured():
    """the "queue" folder of ~/.chiaki-video/config.json: the one cut.py uses, so a second agent that calls this script
    directly waits in the same line"""
    try:
        with open(os.path.join(os.path.expanduser("~"), ".chiaki-video", "config.json"), encoding="utf-8-sig") as f:
            return os.path.expanduser(str(json.load(f).get("queue") or ""))
    except (OSError, ValueError):
        return ""


def root():
    return os.environ.get("CHIAKI_QUEUE_DIR") or configured() or os.path.join(
        (os.environ.get("PUBLIC") or r"C:\Users\Public") if WIN else tempfile.gettempdir(), "chiaki_queue")


def kind_dir(kind):
    return os.path.join(root(), kind)


def slot_names(kind):
    return [f"slot{i}" for i in range(KINDS[kind]["slots"])]


def now():
    return datetime.datetime.now().strftime("%m-%d %H:%M:%S")


def _print(msg):
    try:
        print(f"[run_queue {now()}] {msg}", flush=True)
    except Exception:
        pass


# ---------------------------------------------------------------- locks and tickets
def _lock(path):
    """the 1-byte lock at offset 0 of path -> fd, or None while another handle holds it."""
    fd = os.open(path, os.O_RDWR | os.O_CREAT)
    try:
        if WIN:
            os.lseek(fd, 0, 0)
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        else:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return fd
    except OSError:
        os.close(fd)
        return None


def _unlock(fd):
    try:
        if WIN:
            os.lseek(fd, 0, 0)
            msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
        else:
            fcntl.flock(fd, fcntl.LOCK_UN)
    except OSError:
        pass
    os.close(fd)


def _held(path):
    """someone holds path's lock (probed and let go at once)."""
    if not os.path.exists(path):
        return False
    try:
        fd = _lock(path)
    except OSError:
        return True
    if fd is None:
        return True
    _unlock(fd)
    return False


def _who(kdir, name):
    try:
        with open(os.path.join(kdir, name + ".who"), encoding="utf-8") as f:
            return f.read().strip() or "(starting)"
    except OSError:
        return "(starting)"


def _set_who(kdir, name, text):
    try:
        with open(os.path.join(kdir, name + ".who"), "w", encoding="utf-8") as f:
            f.write(text)
    except OSError:
        pass


def _ticket(waitdir):
    """a ticket in the waiting line, locked while this waiter lives (a dead waiter's ticket is skipped and removed)."""
    os.makedirs(waitdir, exist_ok=True)
    path = os.path.join(waitdir, f"{time.time_ns():020d}_{os.getpid()}_{next(_seq)}.tk")
    for _ in range(100):
        fd = _lock(path)
        if fd is not None:
            return path, fd
        time.sleep(0.02)                     # another waiter is probing it this instant
    raise RuntimeError(f"cannot lock my ticket {path}")


def _alive_tickets(waitdir, before=None):
    """live tickets older than `before` (all when None); dead ones are removed on the way."""
    n = 0
    try:
        names = sorted(os.listdir(waitdir))
    except OSError:
        return 0
    for name in names:
        p = os.path.join(waitdir, name)
        if before is not None and p == before:
            break
        if not name.endswith(".tk"):
            continue
        try:
            fd = os.open(p, os.O_RDWR)
        except OSError:
            continue
        try:
            if WIN:
                os.lseek(fd, 0, 0)
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                os.lseek(fd, 0, 0)
                msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                fcntl.flock(fd, fcntl.LOCK_UN)
            alive = False
        except OSError:
            alive = True
        os.close(fd)
        if alive:
            n += 1
        else:
            try:
                os.remove(p)
            except OSError:
                pass
    return n


def _wait_slot(kdir, names, waitdir, tag, say):
    """first come, first served: take one of `names` once every older live ticket has had its turn -> (name, fd)."""
    tk, tfd = _ticket(waitdir)
    t0 = last = time.time()
    told = False
    try:
        while True:
            ahead = _alive_tickets(waitdir, before=tk)
            free = [n for n in names if not _held(os.path.join(kdir, n + ".lock"))]
            if ahead < len(free):
                for n in free:
                    fd = _lock(os.path.join(kdir, n + ".lock"))
                    if fd is not None:
                        if told:
                            say(f"{tag}: got {n} after {(time.time() - t0) / 60:.1f} min")
                        return n, fd
            if not told or time.time() - last >= REMIND:
                held = "; ".join(f"{n}: {_who(kdir, n).splitlines()[0]}" for n in names if n not in free)
                say(f"{tag}: waiting for a slot, {ahead} ahead" + (f" (held: {held})" if held else ""))
                told, last = True, time.time()
            time.sleep(POLL)
    finally:
        _unlock(tfd)
        try:
            os.remove(tk)
        except OSError:
            pass


# ---------------------------------------------------------------- RAM
class _MEMSTAT(ctypes.Structure):
    _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]


def free_gb():
    if not WIN:
        return _free_gb_posix()
    m = _MEMSTAT()
    m.dwLength = ctypes.sizeof(_MEMSTAT)
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
    return m.ullAvailPhys / 2 ** 30


def _free_gb_posix():
    """Linux: MemAvailable; macOS: free + inactive + speculative pages. Unreadable -> plenty: never block a job over it."""
    try:
        if os.path.exists("/proc/meminfo"):
            with open("/proc/meminfo", encoding="ascii") as f:
                return int(re.search(r"MemAvailable:\s+(\d+)", f.read())[1]) / 2 ** 20
        out = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=5).stdout
        page = int(re.search(r"page size of (\d+)", out)[1])
        return sum(int(m) for m in re.findall(r"Pages (?:free|inactive|speculative):\s+(\d+)", out)) * page / 2 ** 30
    except (OSError, TypeError, ValueError, subprocess.SubprocessError):
        return 1e9


def total_gb():
    try:
        if WIN:
            m = _MEMSTAT()
            m.dwLength = ctypes.sizeof(_MEMSTAT)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            return m.ullTotalPhys / 2 ** 30
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2 ** 30
    except (OSError, ValueError, AttributeError):
        return 32.0


def floor_gb(kind):
    """the free RAM a job of this kind starts at: the KINDS number, at most a fifth of the machine's RAM (an 8 GB laptop
    never has 6 GB free)"""
    return round(min(KINDS[kind]["min_free_gb"], total_gb() / 5), 1)


def _wait_ram(min_gb, tag, say):
    if free_gb() >= min_gb:
        return
    say(f"{tag}: slot taken, waiting for free RAM >= {min_gb:g} GB (now {free_gb():.1f} GB)")
    last = time.time()
    while free_gb() < min_gb:
        time.sleep(MEM_POLL)
        if time.time() - last >= MEM_REMIND:
            say(f"{tag}: still waiting for RAM (now {free_gb():.1f} GB, need {min_gb:g})")
            last = time.time()


# ---------------------------------------------------------------- the job object: children die with this process
if WIN:
    class _IO(ctypes.Structure):
        _fields_ = [(n, ctypes.c_ulonglong) for n in ("r", "w", "o", "rb", "wb", "ob")]


    class _BASIC(ctypes.Structure):
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                    ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD)]


    class _EXT(ctypes.Structure):
        _fields_ = [("Basic", _BASIC), ("Io", _IO), ("ProcessMemoryLimit", ctypes.c_size_t),
                    ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                    ("PeakJobMemoryUsed", ctypes.c_size_t)]


    _job, _job_lock, _job_warned, _self_in_job, _K32 = None, threading.Lock(), False, False, None


def _k32():
    global _K32
    if _K32 is None:
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.CreateJobObjectW.restype = wintypes.HANDLE
        k32.CreateJobObjectW.argtypes = (ctypes.c_void_p, wintypes.LPCWSTR)
        k32.SetInformationJobObject.argtypes = (wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD)
        k32.AssignProcessToJobObject.argtypes = (wintypes.HANDLE, wintypes.HANDLE)
        k32.IsProcessInJob.argtypes = (wintypes.HANDLE, wintypes.HANDLE, ctypes.POINTER(wintypes.BOOL))
        k32.GetCurrentProcess.restype = wintypes.HANDLE
        k32.OpenProcess.restype = wintypes.HANDLE
        k32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        k32.CloseHandle.argtypes = (wintypes.HANDLE,)
        _K32 = k32
    return _K32


def _job_handle(k32):
    """this process's kill-on-close job, made once (call with _job_lock held)."""
    global _job
    if _job is None:
        j = k32.CreateJobObjectW(None, None)
        info = _EXT()
        info.Basic.LimitFlags = 0x2000                      # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if j and k32.SetInformationJobObject(j, 9, ctypes.byref(info), ctypes.sizeof(info)):
            _job = j                                        # never closed: it closes when this process ends
    return _job


def _join_job():
    """this process itself into the job before its first command: every process started from here on is in the job from
    its first instant, so a grandchild the command starts at once cannot slip out before the command is adopted."""
    global _self_in_job
    if not WIN:
        return False
    k32 = _k32()
    with _job_lock:
        if not _self_in_job and _job_handle(k32):
            _self_in_job = bool(k32.AssignProcessToJobObject(_job, k32.GetCurrentProcess()))
    return _self_in_job


_groups = set()


def _follow(pid):
    """macOS, Linux: the command leads its own process group (popen: start_new_session); when this process ends by itself,
    by Ctrl+C or by SIGTERM, the group ends too. SIGKILL cannot be caught: then stop that PID by hand."""
    if not _groups:
        atexit.register(lambda: [_kill_tree(p) for p in list(_groups)])
        if threading.current_thread() is threading.main_thread():
            signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    _groups.add(pid)


def _kill_tree(pid):
    if WIN:
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return
    try:
        os.killpg(pid, signal.SIGKILL)
    except OSError:
        pass


def _adopt(pid, say):
    """pid in this process's kill-on-close job (already there when it was started after _join_job; else put in by its
    PID): when this process ends, by any means, the command ends too."""
    global _job_warned
    if not WIN:
        _follow(pid)
        return True
    k32 = _k32()
    with _job_lock:
        ok, err = False, 0
        if _job_handle(k32):
            h = k32.OpenProcess(0x1101, False, pid)         # PROCESS_QUERY_LIMITED_INFORMATION | SET_QUOTA | TERMINATE
            if h:
                inside = wintypes.BOOL(False)
                if k32.IsProcessInJob(h, _job, ctypes.byref(inside)) and inside.value:
                    ok = True
                else:
                    ok = bool(k32.AssignProcessToJobObject(_job, h))
                    err = ctypes.get_last_error()
                k32.CloseHandle(h)
            else:
                err = ctypes.get_last_error()
        else:
            err = ctypes.get_last_error()
        if not ok and not _job_warned:
            _job_warned = True
            say(f"note: could not tie PID {pid} to this process (error {err}): if this process is stopped, stop that "
                f"PID too")
    return ok


# ---------------------------------------------------------------- slots
def _held_env():
    """{kind: "slot@queue PID"} this process inherited from a queued parent (checked before use: Slot._parent)."""
    out = {}
    for part in (os.environ.get("CHIAKI_QUEUE_HELD") or "").split(","):
        k, _, v = part.partition(":")
        if k in KINDS and v:
            out[k] = v
    return out


class Slot:
    """one slot of `kind` for the length of a with block; run() / popen() start the command inside it."""

    def __init__(self, kind, lane="?", say=None, where="", min_free_gb=None, max_workers=MAX_WORKERS):
        if kind not in KINDS:
            raise ValueError(f"kind {kind!r}: one of {', '.join(KINDS)}")
        self.kind, self.lane, self.where = kind, lane, where
        self.say = say or _print
        self.min_gb = floor_gb(kind) if min_free_gb is None else min_free_gb
        self.max_workers = max(1, int(max_workers))
        self.kdir = kind_dir(kind)
        self.name = self.fd = None
        self.nested = False
        self.tag = f"{kind} {lane}"

    def __enter__(self):
        try:
            os.makedirs(self.kdir, exist_ok=True)
            probe = os.path.join(self.kdir, f"probe_{os.getpid()}_{next(_seq)}.tmp")
            open(probe, "w").close()
            os.remove(probe)
        except OSError as e:
            raise RuntimeError(f"run_queue: the queue folder {self.kdir} is not writable ({e}); set CHIAKI_QUEUE_DIR to "
                               f"a folder every caller can write, the same for all of them") from None
        parent = self._parent()
        if parent:                                          # inside a queued command: share its slot, one at a time
            self.nested = True
            target = parent + ".sub"
            self.name, self.fd = _wait_slot(self.kdir, [target], os.path.join(self.kdir, "wait." + target), self.tag, self.say)
        else:
            self.name, self.fd = _wait_slot(self.kdir, slot_names(self.kind), os.path.join(self.kdir, "wait"), self.tag, self.say)
        self._record(note=f"waiting for >= {self.min_gb:g} GB free RAM")
        try:
            _wait_ram(self.min_gb, self.tag, self.say)
        except BaseException:
            self.__exit__(None, None, None)
            raise
        self._record()
        return self

    def _parent(self):
        """the slot a queued parent holds and handed down in CHIAKI_QUEUE_HELD, when that queue PID still holds it; a stale
        or wrongly inherited value (its holder gone, the slot free or someone else's) -> None: queue as usual."""
        v = _held_env().get(self.kind)
        if not v:
            return None
        name, _, pid = v.rpartition("@")
        if re.fullmatch(r"[\w.]+", name) and pid.isdigit() and _held(os.path.join(self.kdir, name + ".lock")) \
                and re.search(rf"\bqueue PID {pid}\b", _who(self.kdir, name)):
            return name
        self.say(f"{self.tag}: CHIAKI_QUEUE_HELD {self.kind}:{v} is stale (no live queue PID holds that slot): queuing as "
                 f"usual")
        return None

    def __exit__(self, *exc):
        if self.fd is not None:
            _set_who(self.kdir, self.name, "")
            _unlock(self.fd)
            self.fd = None
        return False

    def _record(self, pid=None, cmd=None, note=""):
        head = " | ".join(x for x in (self.lane, f"queue PID {os.getpid()}", f"command PID {pid}" if pid else "",
                                      note or f"since {now()}") if x)
        tail = [x for x in ("in " + self.where if self.where else "", " ".join(map(str, cmd or []))[:300]) if x]
        _set_who(self.kdir, self.name, "\n".join([head] + tail))

    def env(self, base=None):
        """the command's environment: it inherits this slot and this queue PID (nested calls share the slot while this
        process holds it) and the worker cap."""
        e = dict(os.environ if base is None else base)
        held = _held_env()
        held[self.kind] = f"{self.name}@{os.getpid()}"
        e["CHIAKI_QUEUE_HELD"] = ",".join(f"{k}:{v}" for k, v in held.items())
        if self.kind == "web":
            e["CHIAKI_MAX_WORKERS"] = str(self.max_workers)
        return e

    def popen(self, cmd, **kw):
        if self.fd is None:
            raise RuntimeError("Slot.popen outside its with block")
        if self.kind == "web":
            cmd = cap_workers(cmd, self.max_workers, self.say, self.tag)
        kw["env"] = self.env(kw.get("env"))
        _join_job()
        if not WIN:
            kw.setdefault("start_new_session", True)
        p = subprocess.Popen(cmd, **kw)
        _adopt(p.pid, self.say)
        self._record(p.pid, cmd)
        return p

    def run(self, cmd, capture=True, timeout=None, **kw):
        """the command to the end -> subprocess.CompletedProcess (stdout/stderr as text when captured); past `timeout`
        seconds it is killed with its whole process tree (a Blender's or node's own children too) and
        subprocess.TimeoutExpired raised, as subprocess.run does."""
        if capture:
            kw.update(stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
        p = self.popen(cmd, **kw)
        try:
            out, err = p.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            _kill_tree(p.pid)                                      # by PID, the tree under it
            p.kill()                                               # in case that could not
            p.communicate()
            raise
        return subprocess.CompletedProcess(cmd, p.returncode, out, err)


def slot(kind, lane="?", say=None, where="", min_free_gb=None, max_workers=MAX_WORKERS):
    return Slot(kind, lane, say, where, min_free_gb, max_workers)


def _int(v):
    try:
        return int(str(v).strip())
    except ValueError:
        return None


def cap_workers(cmd, cap, say=_print, tag="web"):
    """render_fast's --workers / render.ps1's -Workers at most `cap` (also --workers=N, -Workers:N); one without a value
    or with one that is not a number from 1 up gets `cap`; added when the renderer is called without one."""
    cap = max(1, int(cap))
    cmd, found, i = list(cmd), False, 0
    while i < len(cmd):
        c = str(cmd[i])
        low = c.lower()
        if low in ("--workers", "-workers"):
            found = True
            if i + 1 >= len(cmd):                                   # the flag last, no value: give it one
                say(f"{tag}: {c} without a value -> {c} {cap}")
                cmd.append(str(cap))
            else:
                v = str(cmd[i + 1])
                n = _int(v)
                if n is None and v.startswith("-"):                 # the next flag: this one had no value
                    say(f"{tag}: {c} without a value -> {c} {cap}")
                    cmd.insert(i + 1, str(cap))
                elif n is None or n < 1 or n > cap:
                    say(f"{tag}: {c} {v} -> {cap}")
                    cmd[i + 1] = str(cap)
            i += 2
            continue
        for pre, sep in (("--workers", "="), ("-workers", ":")):
            if low.startswith(pre + sep):
                found = True
                v = c[len(pre) + 1:]
                n = _int(v)
                if n is None or n < 1 or n > cap:
                    say(f"{tag}: {c} -> {c[:len(pre) + 1]}{cap}")
                    cmd[i] = f"{c[:len(pre) + 1]}{cap}"
                break
        i += 1
    if not found:
        base = [os.path.basename(str(c)).lower() for c in cmd]
        if "render_fast.mjs" in base:
            cmd += ["--workers", str(cap)]
        elif "render.ps1" in base:
            cmd += ["-Workers", str(cap)]
    return cmd


# ---------------------------------------------------------------- command line
def status():
    print(f"queue folder {root()}")
    for kind in KINDS:
        kdir = kind_dir(kind)
        names = slot_names(kind)
        try:                    # nested .sub slots, and slots this caller does not count (another CHIAKI_WEB_SLOTS, the MV's)
            extra = sorted(f[:-5] for f in os.listdir(kdir) if f.endswith(".lock") and f[:-5] not in names)
        except OSError:
            extra = []
        for n in names + extra:
            p = os.path.join(kdir, n + ".lock")
            if _held(p):
                lines = _who(kdir, n).splitlines() or ["?"]
                print(f"{kind:8} {n:10} held   {lines[0]}")
                for line in lines[1:]:
                    print(f"{'':26}{line}")
            elif n in names:
                print(f"{kind:8} {n:10} free")
        waits = _alive_tickets(os.path.join(kdir, "wait"))
        try:
            waits += sum(_alive_tickets(os.path.join(kdir, d)) for d in os.listdir(kdir) if d.startswith("wait."))
        except OSError:
            pass
        print(f"{kind:8} {'waiting':10} {waits}   (starts at >= {floor_gb(kind):g} GB free RAM)")
    print(f"free RAM {free_gb():.1f} GB")
    return 0


def main(argv):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except AttributeError:
        pass
    i = argv.index("--") if "--" in argv else len(argv)
    opts, cmd = argv[:i], argv[i + 1:]
    if "--status" in opts:
        return status()
    if not opts or opts[0] not in KINDS or not cmd:
        print(__doc__)
        return 2
    kind, rest = opts[0], opts[1:]

    def opt(key, conv, default):
        if key in rest:
            k = rest.index(key)
            if k + 1 >= len(rest):
                sys.exit(f"run_queue: {key} needs a value")
            try:
                return conv(rest[k + 1])
            except ValueError:
                sys.exit(f"run_queue: {key} {rest[k + 1]!r} is not a number")
        return default

    if len(cmd) < 2:
        sys.exit("run_queue: the command is a program name alone (PowerShell may have eaten its flags): run it from bash "
                 "or Python, the whole command after --")
    lane = opt("--lane", str, os.path.basename(cmd[0]))
    mw = opt("--max-workers", int, MAX_WORKERS)
    if mw < 1:
        sys.exit(f"run_queue: --max-workers must be >= 1 (got {mw})")
    s = Slot(kind, lane, where=os.getcwd(), min_free_gb=opt("--min-free-gb", float, None), max_workers=mw)
    try:
        s.__enter__()
    except RuntimeError as e:
        sys.exit(str(e))
    try:
        t0 = time.time()
        p = s.popen(cmd)
        _print(f"{s.tag}: {s.name}{' (inside its parent slot)' if s.nested else ''}, command PID {p.pid}, queue PID "
               f"{os.getpid()}: stopping either frees the slot")
        try:
            rc = p.wait()
        except KeyboardInterrupt:
            p.terminate()
            rc = p.wait()
        _print(f"{s.tag}: exit {rc}{f' (0x{rc:08X})' if rc > 0x7FFFFFFF else ''} after {(time.time() - t0) / 60:.1f} "
               f"min, {s.name} free")
    finally:
        s.__exit__(None, None, None)
    if rc > 0x7FFFFFFF:          # a crash's NTSTATUS (0xC0000005 …): sys.exit wants a signed 32-bit value, the same code
        rc -= 1 << 32
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
