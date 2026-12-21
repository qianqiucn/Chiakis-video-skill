"""Simulate a first install of the skill on a machine that has only Node and Python.

    python -X utf8 first_install_sim.py --package <x.skill | skill folder> --work <dir>
                                        [--stage baseline|install|all] [--node <node.exe>] [--python <python.exe>]

What it sets up under <work> (nothing outside it is written, and the real home is never used):
    下载 dl/<skill>/         the package unzipped, as a user would have it (a space, non-ASCII, the package's apostrophe)
    用户 O'Neil/             a fake home: USERPROFILE, HOME, APPDATA, LOCALAPPDATA all point here
    py/                      a venv made from --python: a Python that has pip and nothing else ("freshly installed")
    tmp/, pipcache/          TEMP and pip's cache
    report.md, report.json   every command, its exit code, seconds and the tail of its output, then the findings
The environment is rebuilt from a short allow-list: PATH is Windows, Node and that clean Python, and nothing of this
machine's CHIAKI_*, QCRV_*, STUDIO_*, AGY_*, FFMPEG_PATH, PYTHONPATH or PIP_* gets in.

Stages:
    baseline   no downloads: the dependency check, the installer's plan (dry run), the three host installs into the
               fake home, the Studio straight from the unzipped folder (the agent nobody adapted), the mailbox
    install    the slim profile for real (`setup_env.py --profile 2d --no-stems`, about 180 MB from PyPI into
               <work>/venv), the check again, the README's demo render, the Studio with a preview
What it cannot imitate: a machine without Chrome, another operating system, a real third-party agent.
Exit 0 = no FAIL finding; 2 = at least one; 1 = the simulation itself could not run.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

REAL_HOME = Path.home()
KEEP = ["SystemRoot", "windir", "ComSpec", "PATHEXT", "SystemDrive", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432",
        "ProgramData", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432", "NUMBER_OF_PROCESSORS",
        "PROCESSOR_ARCHITECTURE", "OS", "PUBLIC", "ALLUSERSPROFILE"]


class Sim:
    def __init__(self, work: Path, node: str, python: str):
        self.work = work
        self.home = work / "用户 O'Neil"
        self.dl = work / "下载 dl"
        self.py = work / "py"
        self.node = node
        self.python = python
        self.steps: list[dict] = []
        self.findings: list[dict] = []
        self.skill: Path | None = None

    # ---------------------------------------------------------------- environment
    def env(self, *, node: bool = True, python: bool = True, extra: dict | None = None, venv: Path | None = None) -> dict:
        e = {k: os.environ[k] for k in KEEP if k in os.environ}
        home = str(self.home)
        root = e.get("SystemRoot", r"C:\Windows")
        path = [rf"{root}\System32", rf"{root}\System32\Wbem", rf"{root}\System32\WindowsPowerShell\v1.0"]
        if node:
            path.append(str(Path(self.node).parent))
        if venv:
            path.append(str(venv / "Scripts"))
        if python:
            path.append(str(self.py / "Scripts"))
        e.update({
            "USERNAME": "O'Neil", "USERPROFILE": home, "HOME": home, "HOMEDRIVE": home[:2], "HOMEPATH": home[2:],
            "APPDATA": str(self.home / "AppData" / "Roaming"), "LOCALAPPDATA": str(self.home / "AppData" / "Local"),
            "TEMP": str(self.work / "tmp"), "TMP": str(self.work / "tmp"), "PATH": ";".join(path),
            "PIP_CACHE_DIR": str(self.work / "pipcache"), "PIP_DISABLE_PIP_VERSION_CHECK": "1",
        })
        e.update(extra or {})
        return e

    # ---------------------------------------------------------------- running and recording
    def run(self, name: str, argv: list[str], *, env: dict | None = None, cwd: Path | None = None, timeout: int = 900, input: str | None = None) -> dict:
        t = time.time()
        env = env or self.env()
        argv = [str(a) for a in argv]
        argv[0] = self.which(argv[0], env)
        try:
            r = subprocess.run(argv, env=env, cwd=str(cwd or self.skill or self.work), capture_output=True,
                               text=True, encoding="utf-8", errors="replace", timeout=timeout, input=input)
            rc, out = r.returncode, (r.stdout or "") + (("\n[stderr]\n" + r.stderr) if (r.stderr or "").strip() else "")
        except FileNotFoundError as exc:
            rc, out = 127, f"not found: {exc}"
        except subprocess.TimeoutExpired as exc:
            rc, out = 124, f"timed out after {timeout} s\n{(exc.stdout or '')[-2000:] if isinstance(exc.stdout, str) else ''}"
        step = {"name": name, "argv": [str(a) for a in argv], "rc": rc, "seconds": round(time.time() - t, 1), "out": out}
        self.steps.append(step)
        print(f"[{rc:>3}] {step['seconds']:>6.1f}s  {name}")
        return step

    @staticmethod
    def which(name: str, env: dict) -> str:
        """A bare program name as the simulated machine would find it (Windows resolves it on the caller's PATH
        otherwise, which is this machine's); a name it would not find stays bare and fails as it would there."""
        if os.path.sep in name or "/" in name:
            return name
        return shutil.which(name, path=env.get("PATH", "")) or os.path.join("__not_on_the_simulated_PATH__", name)

    def note(self, kind: str, text: str):
        self.findings.append({"kind": kind, "text": text})
        print(f"      {kind}: {text}")

    def expect(self, ok: bool, text: str, kind: str = "FAIL"):
        self.note("OK" if ok else kind, text)
        return ok

    # ---------------------------------------------------------------- the Studio over HTTP
    @staticmethod
    def http(port: int, path: str, *, body: dict | None = None, token: str = "") -> tuple[int, dict | str]:
        req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method="POST" if body is not None else "GET")
        req.add_header("Host", f"localhost:{port}")
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            req.add_header("Content-Type", "application/json")
            req.add_header("Origin", f"http://localhost:{port}")
            req.add_header("X-Studio-Token", token)
        try:
            with urllib.request.urlopen(req, data=data, timeout=60) as r:
                raw = r.read().decode("utf-8", "replace")
                code = r.status
        except urllib.error.HTTPError as exc:
            raw, code = exc.read().decode("utf-8", "replace"), exc.code
        except Exception as exc:
            return 0, str(exc)
        try:
            return code, json.loads(raw)
        except Exception:
            return code, raw

    def start_server(self, project: Path, env: dict) -> tuple[subprocess.Popen, int]:
        p = subprocess.Popen([self.node, str(self.skill / "scripts" / "studio" / "server.mjs"), "--project", str(project), "--no-browser"],
                             env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
        port, buf, t = 0, "", time.time()
        while time.time() - t < 20 and not port:
            line = p.stdout.readline()
            if not line:
                if p.poll() is not None:
                    break
                continue
            buf += line
            if "http://localhost:" in line:
                port = int(line.split("http://localhost:")[1].split("/")[0])
        self.steps.append({"name": f"start the Studio on {project.name}", "argv": ["node", "scripts/studio/server.mjs", "--project", str(project), "--no-browser"],
                           "rc": 0 if port else 1, "seconds": round(time.time() - t, 1), "out": buf})
        print(f"[{0 if port else 1:>3}] {time.time() - t:>6.1f}s  start the Studio on {project.name} (port {port})")
        return p, port


def prepare(sim: Sim, package: Path):
    for d in (sim.home / "AppData" / "Roaming", sim.home / "AppData" / "Local", sim.dl, sim.work / "tmp", sim.work / "pipcache"):
        d.mkdir(parents=True, exist_ok=True)
    if package.is_file():
        with zipfile.ZipFile(package) as z:
            top = sorted({n.split("/")[0] for n in z.namelist()})
            if (sim.dl / top[0]).exists():
                shutil.rmtree(sim.dl / top[0])
            z.extractall(sim.dl)
        sim.skill = sim.dl / top[0]
    else:
        sim.skill = sim.dl / package.name
        if sim.skill.exists():
            shutil.rmtree(sim.skill)
        shutil.copytree(package, sim.skill, ignore=shutil.ignore_patterns(".git", "__pycache__", "node_modules", "*.skill"))
    if not (sim.py / "Scripts" / "python.exe").exists():
        subprocess.check_call([sim.python, "-m", "venv", str(sim.py)])
    # the two things that must be true before anything runs: the home is the fake one, the Python is the clean one
    e = sim.env()
    hp = subprocess.run([Sim.which("python", e), "-X", "utf8", "-c", "import sys, pathlib; print(pathlib.Path.home()); print(sys.executable)"], env=e, capture_output=True, text=True, encoding="utf-8", errors="replace", shell=False, cwd=str(sim.work))
    hn = subprocess.run([sim.node, "-e", "console.log(require('os').homedir())"], env=e, capture_output=True, text=True, encoding="utf-8")
    homes = (hp.stdout or "").strip().splitlines() + (hn.stdout or "").strip().splitlines()
    print("home (python):", homes[0] if homes else "?", "| python:", homes[1] if len(homes) > 1 else "?", "| home (node):", homes[-1] if homes else "?")
    if len(homes) < 3 or Path(homes[0]) != sim.home or Path(homes[2]) != sim.home or str(REAL_HOME).lower() in homes[0].lower() or not homes[1].lower().startswith(str(sim.py).lower()):
        raise SystemExit("the simulated environment still points at the real home or the real Python: stopping before anything runs")
    pk = subprocess.run([Sim.which("python", e), "-X", "utf8", "-m", "pip", "list", "--format=json"], env=e, capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=str(sim.work))
    names = sorted(p["name"].lower() for p in json.loads(pk.stdout or "[]"))
    print("packages the clean Python can see:", names)
    sim.note("OK" if set(names) <= {"pip", "setuptools", "wheel"} else "FAIL", f"the simulated Python starts with only {names}")


def studio_from_bare_folder(sim: Sim, tag: str, env: dict):
    """The agent nobody adapted: the skill is just a folder; it scaffolds a project and the client opens the Studio."""
    sk = sim.skill
    project = sim.work / f"工程 demo {tag}"
    if project.exists():
        shutil.rmtree(project)
    has_np = (sk / "scripts" / "new_project.mjs").exists()
    if not sim.expect(has_np and (sk / "scripts" / "studio" / "server.mjs").exists(), "the package carries the scaffold and the Studio"):
        return
    r = sim.run("scaffold a project as an agent we never adapted", ["node", sk / "scripts" / "new_project.mjs", project, "--name", "第一次试用", "--agent", "Some Agent"], env=env)
    if r["rc"] != 0:
        sim.note("FAIL", "new_project.mjs refused an agent name it does not know: " + r["out"].strip()[-200:])
        r = sim.run("scaffold a project without naming the agent", ["node", sk / "scripts" / "new_project.mjs", project, "--name", "第一次试用"], env=env)
    launcher = project / "打开剪辑台.cmd"
    sim.expect(launcher.exists() and (project / "studio.json").exists() and (project / "web" / "index.html").exists(), "the project has its page, studio.json and its launcher")
    proc, port = sim.start_server(project, env)
    try:
        if not sim.expect(bool(port), "the Studio starts from the unzipped folder with no ffmpeg, no bridge and a Python that has nothing"):
            return
        code, info = sim.http(port, "/api/info")
        code2, pj = sim.http(port, "/api/project?id=index")
        sim.expect(code == 200 and code2 == 200 and isinstance(pj, dict) and pj.get("frames"), f"the page is offered ({pj.get('frames') if isinstance(pj, dict) else pj} frames, preview: {bool(pj.get('preview')) if isinstance(pj, dict) else '?'})")
        code, ui = sim.http(port, "/")
        sim.expect(code == 200 and "剪辑台" in str(ui), "the Studio page loads")
        code, ag = sim.http(port, "/api/agents?id=index")
        sim.steps.append({"name": "who can the notes go to (nobody is waiting)", "argv": ["GET", "/api/agents?id=index"], "rc": 0 if code == 200 else 1, "seconds": 0, "out": json.dumps(ag, ensure_ascii=False, indent=1)})
        token = info.get("token", "") if isinstance(info, dict) else ""
        one = "第一次试用 无预览\n#1 f3（0.13 s，S01）位置 50%, 50%：第一条批注"
        mailbox = sk / "scripts" / "studio" / "mailbox.mjs"
        if not mailbox.exists():
            code, res = sim.http(port, "/api/send", body={"id": "index", "agent": "", "list": one}, token=token)
            sim.steps.append({"name": "send with no agent inbox on the machine", "argv": ["POST", "/api/send"], "rc": 0 if code == 200 else 1, "seconds": 0, "out": json.dumps(res, ensure_ascii=False, indent=1)})
            sim.expect(code == 200 and isinstance(res, dict) and res.get("saved"), "the list is filed in the project")
            sim.note("FAIL", "this package has no mailbox an unadapted agent can use: a send only files the list and copies it (scripts/studio/mailbox.mjs is missing)")
            return
        # ---- the project's own mailbox: an agent that can only run a command when told (check)
        code, res = sim.http(port, "/api/send", body={"id": "index", "agent": "", "list": one}, token=token)
        sim.steps.append({"name": "send while no agent is waiting", "argv": ["POST", "/api/send"], "rc": 0 if code == 200 else 1, "seconds": 0, "out": json.dumps(res, ensure_ascii=False, indent=1)})
        sim.expect(code == 200 and isinstance(res, dict) and res.get("saved") and res.get("sent"), "with nobody waiting, the list is filed and left in the project's inbox")
        r = sim.run("the agent is told 「看批注」 and checks the mailbox", ["node", mailbox, "check", "--project", project, "--app", "Some Agent", "--title", "第一次试用"], env=env)
        sim.expect(r["rc"] == 0 and "第一条批注" in r["out"], "check prints the list")
        r = sim.run("a second check finds nothing new", ["node", mailbox, "check", "--project", project, "--app", "Some Agent"], env=env)
        sim.expect(r["rc"] == 0 and "第一条批注" not in r["out"], "a list is handed over once")
        # ---- an agent that can wait in the background
        w = subprocess.Popen([sim.node, str(mailbox), "wait", "--project", str(project), "--app", "Some Agent", "--title", "第一次试用", "--hours", "0.02"],
                             env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
        time.sleep(2.0)
        code, ag = sim.http(port, "/api/agents?id=index")
        waiting = [a for a in (ag.get("agents") or [])] if isinstance(ag, dict) else []
        sim.steps.append({"name": "who can the notes go to (one agent is waiting)", "argv": ["GET", "/api/agents?id=index"], "rc": 0 if code == 200 else 1, "seconds": 0, "out": json.dumps(ag, ensure_ascii=False, indent=1)})
        if sim.expect(len(waiting) == 1 and "Some Agent" in json.dumps(waiting[0], ensure_ascii=False), "the waiting agent is the one agent the dialog names, under the name it gave"):
            two = one.replace("第一条批注", "第二条批注")
            code, res = sim.http(port, "/api/send", body={"id": "index", "agent": waiting[0]["key"], "list": two}, token=token)
            try:
                out, _ = w.communicate(timeout=20)
            except subprocess.TimeoutExpired:
                w.kill(); out = "(the waiting command did not return)"
            sim.steps.append({"name": "send to the waiting agent; its command returns", "argv": ["POST", "/api/send", "+ mailbox.mjs wait"], "rc": w.returncode if w.returncode is not None else 1, "seconds": 0, "out": json.dumps(res, ensure_ascii=False, indent=1) + "\n--- the waiting command printed ---\n" + out})
            sim.expect(code == 200 and isinstance(res, dict) and res.get("sent") and w.returncode == 0 and "第二条批注" in out, "the waiting agent's command returns with the list")
        else:
            w.kill()
        # ---- the launcher, as a double-click runs it
        text = launcher.read_text(encoding="utf-8", errors="replace")
        if "where node" in text or "node --version" in text:
            r = sim.run("the launcher on a machine without Node", ["cmd", "/c", launcher, "--no-browser", "--no-pause"], env=sim.env(node=False), timeout=30)
            sim.expect(r["rc"] != 0 and ("Node" in r["out"]), "without Node the launcher says so in plain words: " + r["out"].strip()[-160:].replace("\n", " / "))
        else:
            sim.note("FAIL", "the launcher does not check for Node: on a machine without it the window opens and closes, or Windows shows its own error box (not run here for that reason)")
    finally:
        try:
            proc.kill()
        except Exception:
            pass
    return project


def baseline(sim: Sim):
    sk, e = sim.skill, sim.env()
    # 1. the dependency check on a bare machine
    r = sim.run("doctor.py (bare machine)", ["python", "-X", "utf8", sk / "scripts" / "doctor.py"])
    rj = sim.run("doctor.py --json (bare machine)", ["python", "-X", "utf8", sk / "scripts" / "doctor.py", "--json"])
    try:
        d = json.loads(rj["out"].split("\n[stderr]")[0])
        sim.note("OK", f"doctor on a bare machine: required missing = {d['required_missing']}; python packages missing = {len(d['python_packages_missing'])}")
        labels = " ".join(c["label"] for c in d["checks"])
        sim.expect("Studio player" in labels, "the dependency check says whether the Studio can run", kind="WARN")
    except Exception as exc:
        sim.note("FAIL", f"doctor --json did not print JSON: {exc}")
    # 2. the installer's plan
    r = sim.run("setup_env.py --profile 2d --dry-run (the default)", ["python", "-X", "utf8", sk / "scripts" / "setup_env.py", "--profile", "2d", "--venv", sim.work / "venv", "--dry-run"])
    sim.expect(r["rc"] == 0, "the default 2d plan prints")
    if "torch" in r["out"]:
        sim.note("WARN", "the default 2d profile pulls PyTorch and the stem tools (gigabytes); the slim install needs --no-stems")
    r = sim.run("setup_env.py --profile 2d --no-stems --dry-run (slim)", ["python", "-X", "utf8", sk / "scripts" / "setup_env.py", "--profile", "2d", "--venv", sim.work / "venv", "--no-stems", "--dry-run"])
    sim.expect(r["rc"] == 0 and "torch" not in r["out"], "the slim plan installs requirements.txt only")
    # 3. the three host installs, into the fake home
    r = sim.run("install.py --target all", ["python", "-X", "utf8", sk / "scripts" / "install.py", "--target", "all", "--skip-doctor"])
    spots = {"antigravity": sim.home / ".gemini" / "config" / "plugins" / "chiakis-video-skill", "codex": sim.home / ".codex" / "skills" / "chiakis-video-skill", "claude": sim.home / ".claude" / "skills" / "chiakis-video-skill"}
    for host, spot in spots.items():
        hits = list(spot.rglob("SKILL.md"))
        studio = list(spot.rglob("studio/server.mjs"))
        scaffold = list(spot.rglob("new_project.mjs"))
        sim.expect(r["rc"] == 0 and bool(hits) and bool(studio) and bool(scaffold), f"{host}: installed under the fake home with the Studio and the scaffold ({spot.relative_to(sim.home)})")
        # does the rule about the client's review notes reach this host: it must be in what every host is given
        texts = "\n".join(p.read_text(encoding="utf-8", errors="replace") for p in spot.rglob("*.md") if p.name in ("SKILL.md", "production.md", "AGENTS.md"))
        sim.expect("mailbox.mjs" in texts, f"{host}: the installed text tells the agent how review notes arrive (the mailbox)", kind="FAIL")
        left = [str(p.relative_to(spot)) for p in spot.rglob("*.md") if "<SKILL_DIR>" in p.read_text(encoding="utf-8", errors="replace")]
        sim.expect(not left, f"{host}: no <SKILL_DIR> placeholder left" + (f" (in {left[:3]})" if left else ""), kind="WARN")
    for role, tools in {
        "builder": "Read, Glob, Grep, Write, Edit, Bash",
        "reviewer": "Read, Glob, Grep, Bash",
        "writer": "Read, Glob, Grep, Write, Edit",
    }.items():
        agent = sim.home / ".claude" / "agents" / f"chiaki-{role}.md"
        sim.expect(agent.is_file() and f"tools: {tools}" in agent.read_text(encoding="utf-8").splitlines(),
                   f"claude: chiaki-{role} installed with its Claude Code tools")
    # 4. the README's first commands
    r = sim.run("motion_lint on the starter template (README quickstart)", ["node", sk / "scripts" / "motion_lint.mjs", sk / "assets" / "template" / "index.html"])
    sim.expect(r["rc"] == 0, "the starter template lints clean")
    # 5. the Studio from the bare folder
    studio_from_bare_folder(sim, "A", e)
    # 6. the Studio and its mailbox must not need Python at all
    r = sim.run("the Studio's own self-test without Python on PATH", ["node", sk / "scripts" / "studio" / "mailbox.mjs", "self-test"], env=sim.env(python=False)) if (sk / "scripts" / "studio" / "mailbox.mjs").exists() else None
    if r:
        sim.expect(r["rc"] == 0, "the mailbox works with Node alone")


def install(sim: Sim):
    sk = sim.skill
    venv = sim.work / "venv"
    r = sim.run("setup_env.py --profile 2d --no-stems (real, slim)", ["python", "-X", "utf8", sk / "scripts" / "setup_env.py", "--profile", "2d", "--venv", venv, "--no-stems"], timeout=3600)
    sim.expect(r["rc"] == 0, f"the slim install finishes ({r['seconds']} s)")
    vpy = venv / "Scripts" / "python.exe"
    rec = sim.home / ".chiaki-studio" / "env.json"
    try:
        recd = json.loads(rec.read_text(encoding="utf-8"))
    except Exception:
        recd = {}
    sim.expect(bool(recd.get("python")) and Path(recd["python"]).exists() and bool(recd.get("ffmpeg")) and Path(recd["ffmpeg"]).exists(), f"the installer records the Python it installed into, and its ffmpeg ({rec.name}: {recd})")
    rj = sim.run("doctor.py --json with the venv's Python", [vpy, "-X", "utf8", sk / "scripts" / "doctor.py", "--json"])
    try:
        d = json.loads(rj["out"].split("\n[stderr]")[0])
        sim.expect(d["ready_core"], f"after the slim install the core is ready (required missing: {d['required_missing']}; packages missing: {d['python_packages_missing']})")
    except Exception as exc:
        sim.note("FAIL", f"doctor --json after install: {exc}")
    rj = sim.run("doctor.py --json with the Python on PATH (not the venv)", ["python", "-X", "utf8", sk / "scripts" / "doctor.py", "--json"])
    try:
        d = json.loads(rj["out"].split("\n[stderr]")[0])
        sim.expect(d["ready_core"], "the Python a new shell finds also sees the install (else every tool must be told which Python to use): required missing = " + str(d["required_missing"]), kind="WARN")
    except Exception as exc:
        sim.note("FAIL", f"doctor --json on PATH python: {exc}")
    # the README's demo, the way its Quickstart types it (python and node from PATH); then with the venv first on PATH
    out = sim.work / "demo out"
    out.mkdir(exist_ok=True)
    for tag, env in (("PATH as a new shell has it", sim.env()), ("the venv activated", sim.env(venv=venv))):
        mp4 = out / f"demo_{'venv' if 'venv' in tag else 'path'}.mp4"
        r = sim.run(f"README demo render, 5 s ({tag})", ["python", "-X", "utf8", sk / "scripts" / "run_queue.py", "web", "--lane", "sim", "--", "node", sk / "scripts" / "render_fast.mjs", sk / "assets" / "template" / "index.html", "0", "5", mp4], env=env, timeout=1200)
        made = [p for p in out.glob(mp4.stem + "*.mp4") if p.stat().st_size > 10000]
        sim.expect(r["rc"] == 0 and bool(made), f"the demo renders with {tag}" + ("" if made else ": " + r["out"].strip()[-220:].replace("\n", " / ")), kind="FAIL" if "venv" in tag else "WARN")
    # the Studio with a preview, the venv activated (what an agent that followed the wizard has)
    env = sim.env(venv=venv)
    project = studio_from_bare_folder(sim, "B", env)
    if project:
        pv = project / "out" / "preview" / "index.mp4"
        r = sim.run("preview.mjs for the Studio", ["node", sk / "scripts" / "preview.mjs", project / "web" / "index.html", pv], env=env, timeout=1200)
        if sim.expect(r["rc"] == 0 and pv.exists(), "the preview renders into the project"):
            proc, port = sim.start_server(project, env)
            try:
                code, pj = sim.http(port, "/api/project?id=index")
                pvi = pj.get("preview") if isinstance(pj, dict) else None
                sim.expect(bool(pvi) and pvi.get("frames"), f"the Studio finds the preview and reads it ({pvi.get('frames') if pvi else None} frames, {pvi.get('width') if pvi else None} px wide)")
                code, wf = sim.http(port, "/api/waveform?id=index&n=200")
                sim.expect(code == 200, "the waveform request answers")
            finally:
                proc.kill()


def write_report(sim: Sim, package: Path, stages: str):
    fails = [f for f in sim.findings if f["kind"] == "FAIL"]
    warns = [f for f in sim.findings if f["kind"] == "WARN"]
    lines = [f"# First-install simulation: {package.name}", "",
             f"- stages: {stages}; fake home `{sim.home}`; skill at `{sim.skill}`",
             f"- findings: {len(fails)} FAIL, {len(warns)} WARN, {len([f for f in sim.findings if f['kind'] == 'OK'])} OK", "", "## Findings", ""]
    for f in sim.findings:
        lines.append(f"- **{f['kind']}** {f['text']}")
    lines += ["", "## Steps", ""]
    for s in sim.steps:
        tail = s["out"].strip()
        tail = tail if len(tail) < 2600 else tail[:700] + "\n…\n" + tail[-1800:]
        lines += [f"### [{s['rc']}] {s['name']} ({s['seconds']} s)", "", "```", " ".join(s["argv"])[:600], "```", "", "```", tail, "```", ""]
    (sim.work / "report.md").write_text("\n".join(lines), encoding="utf-8")
    (sim.work / "report.json").write_text(json.dumps({"findings": sim.findings, "steps": sim.steps}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n{len(fails)} FAIL, {len(warns)} WARN -> {sim.work / 'report.md'}")
    return 2 if fails else 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Simulate a first install of the skill on a machine that has only Node and Python.")
    ap.add_argument("--package", required=True)
    ap.add_argument("--work", required=True)
    ap.add_argument("--stage", choices=("baseline", "install", "all"), default="baseline")
    ap.add_argument("--node", default=shutil.which("node") or "node")
    ap.add_argument("--python", default=sys.executable)
    args = ap.parse_args()
    work = Path(args.work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    sim = Sim(work, args.node, args.python)
    prepare(sim, Path(args.package).resolve())
    if args.stage in ("baseline", "all"):
        baseline(sim)
    if args.stage in ("install", "all"):
        install(sim)
    return write_report(sim, Path(args.package), args.stage)


if __name__ == "__main__":
    sys.exit(main())
