#!/usr/bin/env python3
"""Real pinned Mongo6 and PostgreSQL17, synthetic isolated catalog only."""
import os
import datetime
import tempfile
import subprocess
import time
import uuid
from postgres_migration_roles import MigrationRoles

OWNER="jav-catalog-"+uuid.uuid4().hex[:10]
MONGO=OWNER+"-mongo"
PG=OWNER+"-pg"
MONGO_IMAGE="mongo:6.0.28@sha256:8b6d8f5bbedb25cb73517b65cf99f13aeb75ad5b157a56c479287a840bbad3ac"
PG_IMAGE="postgres:17@sha256:2c8b5bd9fc09bfde001dd6a6f7cd19294a20be098d555b64c945a1de8a233a49"

def run(a,**kw):return subprocess.run(a,check=True,timeout=300,**kw)

def main():
    try:
        run(["docker","run","-d","--name",MONGO,"--label","codex.owner="+OWNER,
             "-p","127.0.0.1::27017","-e","MONGO_INITDB_ROOT_USERNAME=fixture_root","-e","MONGO_INITDB_ROOT_PASSWORD=fixture-root-password",MONGO_IMAGE],stdout=subprocess.DEVNULL)
        run(["docker","run","-d","--name",PG,"--label","codex.owner="+OWNER,
             "-p","127.0.0.1::5432","-e","POSTGRES_USER=fixture","-e","POSTGRES_PASSWORD=fixture-pg-password","-e","POSTGRES_DB=fixture",PG_IMAGE],stdout=subprocess.DEVNULL)
        mongo=run(["docker","port",MONGO,"27017/tcp"],capture_output=True,text=True).stdout.strip()
        pg=run(["docker","port",PG,"5432/tcp"],capture_output=True,text=True).stdout.strip()
        for _ in range(60):
            if subprocess.run(["docker","exec",MONGO,"mongosh","--quiet","--username","fixture_root","--password","fixture-root-password","--authenticationDatabase","admin","--eval","db.runCommand({ping:1})"],capture_output=True,timeout=5).returncode==0 and subprocess.run(["docker","exec",PG,"pg_isready","-h","127.0.0.1","-U","fixture","-d","fixture"],capture_output=True,timeout=5).returncode==0:break
            time.sleep(1)
        else:raise RuntimeError("native fixture not ready")
        base={k:v for k,v in os.environ.items() if not k.startswith(("OP_","VPS_OP_","RAMJET__","JAV_MONGO_IT_URI","RAMJET_JAV_MIGRATION_"))}
        roles=MigrationRoles(PG,pg,"fixture","catalog")
        roles.bootstrap()
        with tempfile.TemporaryDirectory() as td:
            binary=td+"/jav-catalog-migration"
            run(["go","build","-o",binary,"./cmd/jav-catalog-migration"],env=base)
            run([binary,"prepare"],env=dict(base,RAMJET_JAV_MIGRATION_PG_DSN=roles.dsn(roles.schema_login)))
        roles.grant_and_verify()
        env=dict(base,RAMJET_JAV_FIXTURE="owned-native-synthetic",RAMJET_JAV_MONGO_ADDR=mongo,RAMJET_JAV_PG_DSN="postgres://fixture:fixture-pg-password@"+pg+"/fixture?sslmode=disable",
                 RAMJET_JAV_RUNTIME_PG_DSN=roles.dsn(roles.runtime),RAMJET_JAV_SCHEMA_PG_DSN=roles.dsn(roles.schema_login),
                 RAMJET_JAV_IMPORT_PG_DSN=roles.dsn(roles.importer))
        run(["go","test","./internal/tasks/jav/http","-run","TestNativeCatalogMigration","-count=1","-v"],env=env)
        # Exact manual operator CLI in separate neutral synthetic namespaces.
        run(["docker","exec",MONGO,"mongosh","--quiet","--username","fixture_root","--password","fixture-root-password","--authenticationDatabase","admin","--eval",
             "const d=db.getSiblingDB('cli_fixture');const a=d.actress.insertOne({name:'neutral'}).insertedId;for(let i=39;i>=0;i--){let w='batch-'+String(i).padStart(2,'0');let id=d.movies.insertOne({name:w,actresses:[a]}).insertedId;d.fulltext.insertOne({word:w,movies:[id]})};d.actress.createIndex({name:1},{unique:true});d.movies.createIndex({name:1},{unique:true});d.fulltext.createIndex({word:1},{unique:true})"],stdout=subprocess.DEVNULL)
        run(["docker","exec",PG,"createdb","-U","fixture","cli_fixture"])
        cli_roles=MigrationRoles(PG,pg,"cli_fixture","catalog")
        cli_roles.bootstrap()
        migration_env=dict(base,RAMJET_JAV_MIGRATION_MONGO_URI="mongodb://fixture_root:fixture-root-password@"+mongo+"/?authSource=admin",
                           RAMJET_JAV_MIGRATION_PG_DSN=cli_roles.dsn(cli_roles.importer))
        with tempfile.TemporaryDirectory() as td:
            binary=td+"/jav-catalog-migration"
            run(["go","build","-o",binary,"./cmd/jav-catalog-migration"],env=base)
            run([binary,"prepare"],env=dict(migration_env,RAMJET_JAV_MIGRATION_PG_DSN=cli_roles.dsn(cli_roles.schema_login)))
            cli_roles.grant_and_verify()
            denied=subprocess.run([binary,"prepare"],env=migration_env,capture_output=True,timeout=20)
            if denied.returncode==0:raise RuntimeError("non-owner import login unexpectedly prepared schema")
            mismatch=subprocess.run([binary,"verify","--source-db","cli_fixture"],env=migration_env,capture_output=True,timeout=20)
            if mismatch.returncode==0 or b"parity mismatch" not in mismatch.stderr:raise RuntimeError("empty target dry-run did not refuse")
            nofreeze=subprocess.run([binary,"import","--source-db","cli_fixture"],env=migration_env,capture_output=True,timeout=20)
            if nofreeze.returncode==0:raise RuntimeError("unverified freeze accepted")
            deadline=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(minutes=1)).isoformat()
            for _ in range(2):
                run([binary,"import","--source-db","cli_fixture","--quiesced-until",deadline],env=migration_env)
            run([binary,"verify","--source-db","cli_fixture"],env=migration_env)
            out=run(["docker","exec",PG,"psql","-X","-At","-U","fixture","-d","cli_fixture","-c","SELECT source_count FROM ramjet_jav.snapshot_seal WHERE source_db='cli_fixture'"],capture_output=True,text=True)
            if out.stdout.strip()!="81":raise RuntimeError("actual CLI seal count mismatch")
            indexed_env=dict(base,RAMJET_JAV_INDEXED_FIXTURE="owned-native-synthetic",RAMJET_JAV_MONGO_ADDR=mongo,
                             RAMJET_JAV_RUNTIME_PG_DSN=cli_roles.dsn(cli_roles.runtime))
            run(["go","test","./internal/tasks/jav/http","-run","TestNativeIndexedCatalogReads","-count=1","-v"],env=indexed_env)

    finally:
        for n in (MONGO,PG):subprocess.run(["docker","rm","-fv",n],capture_output=True,timeout=20)
if __name__=="__main__":main()
