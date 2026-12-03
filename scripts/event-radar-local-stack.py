"""Resume this workstation's isolated WSL database and its loopback auth/API services."""
import base64
import datetime
import fcntl
import hashlib
import hmac
import json
import os
import pathlib
import re
import socket
import argparse
import subprocess
import time
import urllib.parse

from datetime import timezone

BASE = pathlib.Path.home() / ".cache/chartradar-dev-20261129-e8b6"
ROOT = pathlib.Path(__file__).resolve().parents[1]
DOTENV = ROOT / ".env.local"


def listening(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=1):
            return True
    except OSError:
        return False


def resume(name, port, args, env):
    if not listening(port):
        with (BASE / (name + ".log")).open("ab") as log:
            proc = subprocess.Popen(args, cwd=BASE, env=env, start_new_session=True,
                                    stdin=subprocess.DEVNULL, stdout=log, stderr=log)
            (BASE / (name + ".pid")).write_text(str(proc.pid))
            for _ in range(50):
                if listening(port):
                    break
                if proc.poll() is not None:
                    raise RuntimeError(name + " failed to start")
                time.sleep(0.2)
    if not listening(port):
        raise RuntimeError(name + " loopback port unavailable")


def b64(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=")


def jwt(role, key, now):
    encode = lambda obj: b64(json.dumps(obj, separators=(",", ":")).encode())
    payload = encode({"iss": "supabase", "role": role, "iat": now, "exp": now + 7 * 86400})
    msg = encode({"alg": "HS256", "typ": "JWT"}) + b"." + payload
    return (msg + b"." + b64(hmac.digest(key.encode(), msg, hashlib.sha256))).decode()


def run(*, renew=True):
    os.umask(0o077)
    original = DOTENV.read_text(encoding="utf-8-sig")
    values = dict(line.split("=", 1) for line in original.splitlines() if re.match(r"^\w+=", line))
    if values.get("EVENT_RADAR_MODE") != "local" or any(values.get(k) != "http://127.0.0.1:56430" for k in
            ("NEXT_PUBLIC_SUPABASE_URL", "EVENT_RADAR_DEV_SUPABASE_URL")):
        raise RuntimeError("Expected isolated worktree configuration")
    key = (BASE / "jwt.key").read_text().strip()
    password = urllib.parse.quote((BASE / "pg.pass").read_text().strip(), safe="")
    dsn = "postgres://postgres:" + password + "@127.0.0.1:56432/postgres?sslmode=disable"
    address = "http://127.0.0.1:56430/auth/v1"
    pg = BASE / "pg/usr/lib/postgresql/18/bin"
    env = {**os.environ, "LD_LIBRARY_PATH": str(BASE / "pg/usr/lib/x86_64-linux-gnu")}
    if not listening(56432):
        subprocess.run([str(pg / "pg_ctl"), "-w", "-D", str(BASE / "data"), "-l", str(BASE / "pg.log"),
                        "-o", "-h 127.0.0.1 -p 56432", "start"], check=True, env=env)
    resume("auth", 56431, [str(BASE / "auth/auth")], {
        **env, "GOTRUE_API_HOST": "127.0.0.1", "GOTRUE_API_PORT": "56431",
        "API_EXTERNAL_URL": address, "GOTRUE_SITE_URL": "http://127.0.0.1:56435",
        "GOTRUE_DB_DRIVER": "postgres", "DATABASE_URL": dsn + "&search_path=public,auth",
        "GOTRUE_DB_MIGRATIONS_PATH": str(BASE / "auth/migrations"), "GOTRUE_JWT_SECRET": key,
        "GOTRUE_JWT_AUD": "authenticated", "GOTRUE_JWT_ADMIN_ROLES": "service_role",
        "GOTRUE_JWT_DEFAULT_GROUP_NAME": "authenticated", "GOTRUE_MAILER_AUTOCONFIRM": "true",
        "GOTRUE_EXTERNAL_EMAIL_ENABLED": "true", "GOTRUE_DISABLE_SIGNUP": "false"})
    resume("rest", 56433, [str(BASE / "postgrest/postgrest")], {
        **env, "PGRST_DB_URI": dsn, "PGRST_JWT_SECRET": key, "PGRST_DB_SCHEMAS": "public",
        "PGRST_DB_ANON_ROLE": "anon", "PGRST_SERVER_HOST": "127.0.0.1", "PGRST_SERVER_PORT": "56433"})
    resume("gateway", 56430, ["python3", str(BASE / "gateway.py")], env)
    now = int(time.time())
    keys = {"NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY": "anon", "SUPABASE_SERVICE_ROLE_KEY": "service_role",
            "EVENT_RADAR_DEV_SERVICE_KEY": "service_role"}
    expiry = min(json.loads(base64.urlsafe_b64decode(values[k].split(".")[1] + "==="))["exp"] for k in keys)
    if renew and expiry - now < 86400:
        for k, role in keys.items():
            original = re.sub(r"(?m)^" + k + r"=.*$", k + "=" + jwt(role, key, now), original)
        temporary = DOTENV.with_name(".env.local.renewing")
        with temporary.open("x", encoding="utf-8") as out:
            out.write(original)
        temporary.replace(DOTENV)
        expiry = now + 7 * 86400
        print("Development role credentials renewed. Rebuild Next and restart the development worker.")
    print("Development services ready. Local JWT expiry", datetime.datetime.fromtimestamp(expiry, timezone.utc).isoformat())


def resume_stack(*, renew=True):
    with (BASE / "event-radar-resume.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        run(renew=renew)


def supervise():
    # Keep the WSL session alive and restart only missing loopback services.
    with (BASE / "event-radar-watch.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("Development stack already supervised", flush=True)
            return
        while True:
            try:
                if not all(listening(port) for port in (56432, 56431, 56433, 56430)):
                    resume_stack(renew=False)
                    print("Resumed missing development services", flush=True)
            except (OSError, RuntimeError, subprocess.SubprocessError) as error:
                print("Development service recovery deferred:", type(error).__name__, flush=True)
            time.sleep(15)


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--watch", action="store_true", help="Keep the existing development stack running")
    if args.parse_args().watch:
        supervise()
    else:
        resume_stack()
