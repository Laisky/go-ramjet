#!/usr/bin/env python3
"""Real Mongo6 with synthetic HTML, never contact Telegram."""
import os
import subprocess
import time
import uuid

NAME="notes-native-"+uuid.uuid4().hex[:12]
IMAGE="mongo:6.0.28@sha256:8b6d8f5bbedb25cb73517b65cf99f13aeb75ad5b157a56c479287a840bbad3ac"

def run(a,**kw):return subprocess.run(a,check=True,timeout=300,**kw)

def main():
    try:
        run(["docker","run","-d","--name",NAME,"--label","codex.owner="+NAME,
             "-p","127.0.0.1::27017","-e","MONGO_INITDB_ROOT_USERNAME=fixture_root","-e","MONGO_INITDB_ROOT_PASSWORD=fixture-root-password",IMAGE],stdout=subprocess.DEVNULL)
        addr=run(["docker","port",NAME,"27017/tcp"],capture_output=True,text=True).stdout.strip()
        for _ in range(45):
            if subprocess.run(["docker","exec",NAME,"mongosh","--quiet","--username","fixture_root","--password","fixture-root-password","--authenticationDatabase","admin","--eval","db.runCommand({ping:1})"],capture_output=True,timeout=5).returncode==0:break
            time.sleep(1)
        else:raise RuntimeError("native note fixture not ready")
        env={k:v for k,v in os.environ.items() if not k.startswith(("OP_","VPS_OP_","RAMJET__"))}
        env.update(RAMJET_NOTES_FIXTURE="owned-native-synthetic",RAMJET_NOTES_MONGO_ADDR=addr)
        run(["go","test","./internal/tasks/telegram/notes","-run","TestNativeFetchedNotePersists","-count=1","-v"],env=env)
    finally:subprocess.run(["docker","rm","-fv",NAME],capture_output=True,timeout=20)
if __name__=="__main__":main()
