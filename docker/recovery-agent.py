import datetime as dt
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time


SPOOL = Path("/recovery-control")
REPOS = [1, 2] if os.getenv("PGBACKREST_REPO2_TYPE") else [1]


def execute(args, timeout=120):
    result = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        print(f"{args[0]} failed: {(result.stderr or result.stdout)[-3000:]}", flush=True)
        raise RuntimeError(f"{args[0]} failed. Refer to recovery-agent logs.")
    return result.stdout.strip()


def pgbackrest(*args, timeout=120):
    return execute(["pgbackrest", "--stanza=queue", *args], timeout)


def psql(sql):
    return execute(["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", os.environ["POSTGRES_USER"],
                    "-d", os.environ["POSTGRES_DB"], "-c", sql])


def archived_time(run_id):
    timestamp = psql(f"UPDATE recovery_runs SET updated_at = clock_timestamp() WHERE id = {int(run_id)} RETURNING clock_timestamp()")
    if not timestamp:
        raise RuntimeError("Recovery run is missing from PostgreSQL.")
    wal = psql("SELECT pg_walfile_name(pg_current_wal_flush_lsn() - 1)")
    psql("SELECT pg_switch_wal()")
    with tempfile.TemporaryDirectory() as directory:
        for repo in REPOS:
            destination = Path(directory) / f"{repo}-{wal}"
            deadline = time.monotonic() + 60
            while not destination.is_file() and time.monotonic() < deadline:
                result = subprocess.run(["pgbackrest", "--stanza=queue", f"--repo={repo}",
                                         "archive-get", wal, str(destination)], capture_output=True, timeout=20)
                if result.returncode not in (0, 1):
                    print((result.stderr or result.stdout).decode(errors="replace")[-3000:], flush=True)
                    raise RuntimeError(f"Could not read WAL from repository {repo}.")
                if not destination.is_file():
                    time.sleep(1)
            if not destination.is_file():
                raise RuntimeError(f"WAL has not yet been archived to repository {repo}.")
    return dt.datetime.fromisoformat(timestamp).isoformat()


def perform(item):
    kind = item["kind"]
    if kind == "backup":
        pgbackrest("stanza-create")
        for repo in REPOS:
            pgbackrest(f"--repo={repo}", "--type=full", "backup", timeout=5300)
        backups = json.loads(pgbackrest("--repo=1", "--output=json", "info"))[0]["backup"]
        label = backups[-1]["label"]
        return {"backup_label": label, "recoverable_at": archived_time(item["id"]),
                "detail": f"Full backup {label} verified in {len(REPOS)} configured repository/repositories."}
    if kind == "monitor":
        return {"recoverable_at": archived_time(item["id"]), "detail": "Recovery WAL segment confirmed in all configured repositories."}
    if kind == "restore":
        target = item.get("target_at")
        mode = "time" if target else "backup"
        selection = dt.datetime.fromisoformat(target).isoformat() if target else item["backup_label"]
        name = f"job-{item['id']}"
        if not (Path("/restore") / name).exists():
            output = execute(["/opt/queue/restore-test.sh", name, mode, selection], timeout=5400)
            evidence = json.loads(output.splitlines()[-1])
            if not evidence["isolated"]:
                raise RuntimeError("The isolated database did not reach its recovery target.")
            return {"detail": json.dumps({"isolated_data": name, "verified": evidence})}
        raise RuntimeError("An isolated directory already exists for this recovery job.")
    raise ValueError("Unsupported recovery request.")


def process(request):
    result = request.with_suffix(".result")
    if result.exists():
        return
    try:
        item = json.loads(request.read_text())
        if int(request.stem) != item["id"]:
            raise ValueError("Recovery request identifier mismatch.")
        outcome = {"ok": True, **perform(item)}
    except (KeyError, ValueError, OSError, subprocess.TimeoutExpired, RuntimeError) as error:
        print(f"Recovery request {request.stem}: {error}", flush=True)
        outcome = {"ok": False, "detail": str(error)}
    temporary = request.with_suffix(".working")
    temporary.write_text(json.dumps(outcome))
    temporary.chmod(0o644)
    temporary.replace(result)


while True:
    for request in sorted(SPOOL.glob("*.request"), key=lambda file: int(file.stem) if file.stem.isdigit() else 0):
        if re.fullmatch(r"[1-9][0-9]*", request.stem) and not request.is_symlink() and time.time() - request.stat().st_mtime < 7200:
            process(request)
    for result_file in SPOOL.glob("*.result"):
        if time.time() - result_file.stat().st_mtime > 86400 and not result_file.with_suffix(".request").exists():
            result_file.unlink()
    time.sleep(2)
