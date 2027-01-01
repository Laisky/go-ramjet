#!/usr/bin/env python3
"""Synthetic, owned native MongoDB/PostgreSQL audit migration fixture."""
import os
import datetime
import tempfile
import subprocess
import struct
import time
import uuid
from postgres_migration_roles import MigrationRoles

OWNER="gptchat-migration-"+uuid.uuid4().hex[:10]
MONGO=OWNER+"-mongo"
PG=OWNER+"-pg"
MONGO_IMAGE="mongo:6.0.28@sha256:8b6d8f5bbedb25cb73517b65cf99f13aeb75ad5b157a56c479287a840bbad3ac"
PG_IMAGE="postgres:17@sha256:2c8b5bd9fc09bfde001dd6a6f7cd19294a20be098d555b64c945a1de8a233a49"

def run(a,**kw):
    return subprocess.run(a,check=True,timeout=300,**kw)

def main():
    try:
        run(["docker","run","-d","--name",MONGO,"--label","codex.owner="+OWNER,
             "-p","127.0.0.1::27017","-e","MONGO_INITDB_ROOT_USERNAME=fixture_root",
             "-e","MONGO_INITDB_ROOT_PASSWORD=fixture-root-password",MONGO_IMAGE],stdout=subprocess.DEVNULL)
        run(["docker","run","-d","--name",PG,"--label","codex.owner="+OWNER,
             "-p","127.0.0.1::5432","-e","POSTGRES_USER=fixture","-e","POSTGRES_PASSWORD=fixture-pg-password",
             "-e","POSTGRES_DB=fixture",PG_IMAGE],stdout=subprocess.DEVNULL)
        mongo=run(["docker","port",MONGO,"27017/tcp"],capture_output=True,text=True).stdout.strip()
        pg=run(["docker","port",PG,"5432/tcp"],capture_output=True,text=True).stdout.strip()
        mongosh=["docker","exec",MONGO,"mongosh","--quiet","--username","fixture_root","--password","fixture-root-password","--authenticationDatabase","admin","--eval"]
        for _ in range(60):
            if subprocess.run(mongosh+["db.runCommand({ping:1})"],capture_output=True,timeout=5).returncode==0 and subprocess.run(["docker","exec",PG,"pg_isready","-h","127.0.0.1","-U","fixture","-d","fixture"],capture_output=True,timeout=5).returncode==0:
                break
            time.sleep(1)
        else: raise RuntimeError("fixture not ready")
        run(mongosh+["db.getSiblingDB('fixture').createUser({user:'fixture_app',pwd:'fixture-mongo-password',roles:[{role:'readWrite',db:'fixture'}]})"],stdout=subprocess.DEVNULL)
        base_env={k:v for k,v in os.environ.items() if not k.startswith(("OP_","VPS_OP_","RAMJET__","RAMJET_GPTCHAT_MIGRATION_"))}
        # Actual explicit schema CLI and separate importer/runtime identities.
        roles=MigrationRoles(PG,pg,"fixture","audit")
        roles.bootstrap()
        # Real pre-codec schema + raw historical row. prepare must extend it
        # without rewriting bytes, changing identity or silently dropping data.
        legacy_elements = (b"\x07_id\0" + bytes(12) + b"\x0aprompt\0" +
                           b"\x02model\0" + struct.pack("<i", 1) + b"\0" +
                           b"\x09legacy_date\0" + struct.pack("<q", -1234567890))
        legacy_raw = struct.pack("<i", len(legacy_elements) + 5) + legacy_elements + b"\0"
        roles._query(roles.schema_login, f"""CREATE SCHEMA ramjet_gptchat;
CREATE TABLE ramjet_gptchat.conversations (
 object_id bytea PRIMARY KEY CHECK (octet_length(object_id)=12),
 objectid_timestamp timestamptz NOT NULL,
 payload_bson bytea NOT NULL CHECK (octet_length(payload_bson)>=5)
);
INSERT INTO ramjet_gptchat.conversations VALUES(decode(repeat('00',12),'hex'),
 '1970-01-01 00:00:00+00',decode('{legacy_raw.hex()}','hex'));""")
        with tempfile.TemporaryDirectory() as td:
            binary=td+"/gptchat-audit-migration"
            run(["go","build","-o",binary,"./cmd/gptchat-audit-migration"],env=base_env)
            run([binary,"prepare"],env=dict(base_env,RAMJET_GPTCHAT_MIGRATION_PG_DSN=roles.dsn(roles.schema_login)))
        roles.grant_and_verify()
        env=dict(base_env,RAMJET_CHAT_MIGRATION_FIXTURE="owned-native-synthetic", RAMJET_CHAT_MONGO_ADDR=mongo,RAMJET_CHAT_POSTGRES_DSN="postgres://fixture:fixture-pg-password@"+pg+"/fixture?sslmode=disable",
                 RAMJET_CHAT_RUNTIME_PG_DSN=roles.dsn(roles.runtime),RAMJET_CHAT_HOME_PG_DSN=roles.dsn(roles.home),
                 RAMJET_CHAT_SCHEMA_PG_DSN=roles.dsn(roles.schema_login),RAMJET_CHAT_IMPORT_PG_DSN=roles.dsn(roles.importer))
        run(["go","test","./internal/tasks/gptchat/http","-run","TestConversationNativeAuthority","-count=1","-v"],env=env)
        # Exercise the actual operator CLI in separate synthetic namespaces.
        run(mongosh+["db.getSiblingDB('cli_fixture').conservations.insertMany([{model:'a'},{model:'b',text:'neutral synthetic CLI compression. '.repeat(300)}])"],stdout=subprocess.DEVNULL)
        run(["docker","exec",PG,"createdb","-U","fixture","cli_fixture"])
        cli_roles=MigrationRoles(PG,pg,"cli_fixture","audit")
        cli_roles.bootstrap()
        migration_env=dict(base_env,RAMJET_GPTCHAT_MIGRATION_MONGO_URI="mongodb://fixture_root:fixture-root-password@"+mongo+"/?authSource=admin",
                           RAMJET_GPTCHAT_MIGRATION_PG_DSN=cli_roles.dsn(cli_roles.importer))
        with tempfile.TemporaryDirectory() as td:
            binary=td+"/gptchat-audit-migration"
            run(["go","build","-o",binary,"./cmd/gptchat-audit-migration"],env=base_env)
            run([binary,"prepare"],env=dict(migration_env,RAMJET_GPTCHAT_MIGRATION_PG_DSN=cli_roles.dsn(cli_roles.schema_login)))
            cli_roles.grant_and_verify()
            denied=subprocess.run([binary,"prepare"],env=migration_env,capture_output=True,timeout=20)
            if denied.returncode==0:
                raise RuntimeError("non-owner import login unexpectedly prepared schema")
            mismatch=subprocess.run([binary,"verify","--source-db","cli_fixture"],env=migration_env,capture_output=True,timeout=20)
            if mismatch.returncode==0 or b"parity mismatch" not in mismatch.stderr:
                raise RuntimeError("empty target dry-run did not detect mismatch")
            run([binary,"backfill","--source-db","cli_fixture"],env=migration_env)
            run([binary,"verify","--source-db","cli_fixture"],env=migration_env)
            deadline=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(minutes=1)).isoformat()
            for _ in range(2):
                run([binary,"import","--source-db","cli_fixture","--quiesced-until",deadline],env=migration_env)
            out=run(["docker","exec",PG,"psql","-X","-At","-U","fixture","-d","cli_fixture","-c",
                     "SELECT source_count FROM ramjet_gptchat.migration_seal WHERE source_db='cli_fixture'"],capture_output=True,text=True)
            if out.stdout.strip()!="2":
                raise RuntimeError("actual CLI seal count mismatch")
            codecs=run(["docker","exec",PG,"psql","-X","-At","-U","fixture","-d","cli_fixture","-c",
                        "SELECT count(*) FILTER(WHERE storage_codec=0),count(*) FILTER(WHERE storage_codec=1) FROM ramjet_gptchat.conversations"],capture_output=True,text=True)
            if codecs.stdout.strip()!="1|1":
                raise RuntimeError("actual CLI did not exercise both storage codecs")

    finally:
        for n in (MONGO,PG):
            subprocess.run(["docker","rm","-fv",n],capture_output=True,timeout=20)
if __name__=="__main__":
    main()
