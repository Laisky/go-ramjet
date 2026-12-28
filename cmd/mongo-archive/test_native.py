#!/usr/bin/env python3
"""Run only disposable synthetic MongoDB and MinIO containers."""
import os
from pathlib import Path
import subprocess
import time
import urllib.request
import uuid

OWNER = "archive-fixture-" + uuid.uuid4().hex[:12]
MONGO = OWNER + "-mongo"
MINIO = OWNER + "-minio"
MONGO_IMAGE = "mongo:6.0.28@sha256:8b6d8f5bbedb25cb73517b65cf99f13aeb75ad5b157a56c479287a840bbad3ac"
MINIO_IMAGE = "pgsty/minio@sha256:b6bfe7239bfc83fb90d31612d9704d86039dd714f7904b3f1ad68f211e602372"


def run(args, **kwargs):
    return subprocess.run(args, check=True, timeout=180, **kwargs)


def main():
    try:
        run(["docker", "run", "-d", "--name", MONGO, "--network", "none",
             "--label", "codex.owner=" + OWNER,
             "-e", "MONGO_INITDB_ROOT_USERNAME=fixture",
             "-e", "MONGO_INITDB_ROOT_PASSWORD=fixture-mongo-password", MONGO_IMAGE],
            stdout=subprocess.DEVNULL)
        # MinIO accessible only on localhost; synthetic credentials and no
        # production volumes or network aliases are used.
        run(["docker", "run", "-d", "--name", MINIO, "--label", "codex.owner=" + OWNER,
             "-p", "127.0.0.1::9000", "-e", "MINIO_ROOT_USER=fixtureaccess",
             "-e", "MINIO_ROOT_PASSWORD=fixturesecret123", MINIO_IMAGE, "minio", "server", "/data"],
            stdout=subprocess.DEVNULL)
        endpoint = run(["docker", "port", MINIO, "9000/tcp"], capture_output=True, text=True).stdout.strip()
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            try:
                with urllib.request.urlopen("http://" + endpoint + "/minio/health/ready", timeout=2):
                    pass
                p = subprocess.run(["docker", "exec", MONGO, "mongosh", "--quiet",
                                    "--username", "fixture", "--password", "fixture-mongo-password",
                                    "--authenticationDatabase", "admin", "--eval", "db.runCommand({ping:1})"],
                                   capture_output=True, timeout=5)
                if p.returncode == 0:
                    break
            except (OSError, subprocess.TimeoutExpired):
                pass
            time.sleep(1)
        else:
            raise RuntimeError("disposable fixture not ready")
        # Explicitly synthetic source setup; wait for authenticated server.
        run(["docker", "exec", MONGO, "mongosh", "--quiet", "--username", "fixture",
             "--password", "fixture-mongo-password", "--authenticationDatabase", "admin",
             "--eval", "db.getSiblingDB('fixture').probe.insertMany([{_id:1,label:'a'},{_id:2,label:'b'}]); db.getSiblingDB('fixture').probe.createIndex({label:1},{unique:true})"],
            stdout=subprocess.DEVNULL)
        for name,password in (("source","fixture-mongo-password"),("bad","invalid-synthetic-password")):
            run(["docker","exec","-i",MONGO,"sh","-c",
                 'umask 077; cat > "/tmp/$1.yaml"', "sh",name],
                input=("uri: mongodb://fixture:"+password+"@127.0.0.1:27017/?authSource=admin\n").encode())
        env = dict(os.environ, MONGO_ARCHIVE_TEST_CONTAINER=MONGO,
                   MONGO_ARCHIVE_TEST_ENDPOINT=endpoint, MONGO_ARCHIVE_TEST_OWNER=OWNER)
        run(["go","test","./cmd/mongo-archive","-run","TestNativeArchiveRestore","-count=1","-v"],
            cwd=Path(__file__).resolve().parents[2],env=env)
    finally:
        for name in (MONGO,MINIO):
            subprocess.run(["docker","rm","-fv",name],capture_output=True,timeout=15)


if __name__ == "__main__":
    main()
