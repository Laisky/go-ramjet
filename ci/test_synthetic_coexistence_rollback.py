#!/usr/bin/env python3
"""Disposable combined #140/#141 native synthetic proof only."""
import datetime,os,pathlib,sys,subprocess,tempfile,time,uuid
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'ci'))
from postgres_migration_roles import MigrationRoles
OWNER="goose-coexist-"+uuid.uuid4().hex[:10]
MONGO=OWNER+"-mongo";PG=OWNER+"-pg"
MONGO_IMAGE="mongo:6.0.28@sha256:8b6d8f5bbedb25cb73517b65cf99f13aeb75ad5b157a56c479287a840bbad3ac"
PG_IMAGE="postgres:17@sha256:2c8b5bd9fc09bfde001dd6a6f7cd19294a20be098d555b64c945a1de8a233a49"
def run(a,**kw):return subprocess.run(a,check=True,timeout=300,**kw)
def clean(n):
 r=subprocess.run(["docker","inspect","--format",'{{index .Config.Labels "codex.owner"}}',n],capture_output=True,text=True,timeout=10)
 if r.returncode==0 and r.stdout.strip()==OWNER:subprocess.run(["docker","rm","-fv",n],capture_output=True,timeout=20)
def main():
 try:
  run(["docker","run","--pull","never","-d","--name",MONGO,"--label","codex.owner="+OWNER,"--cpus","1","--memory","768m","-p","127.0.0.1::27017","-e","MONGO_INITDB_ROOT_USERNAME=fixture_root","-e","MONGO_INITDB_ROOT_PASSWORD=fixture-root-password",MONGO_IMAGE],stdout=subprocess.DEVNULL)
  run(["docker","run","--pull","never","-d","--name",PG,"--label","codex.owner="+OWNER,"--cpus","1","--memory","768m","-p","127.0.0.1::5432","-e","POSTGRES_USER=fixture","-e","POSTGRES_PASSWORD=fixture-pg-password","-e","POSTGRES_DB=fixture",PG_IMAGE],stdout=subprocess.DEVNULL)
  mongo=run(["docker","port",MONGO,"27017/tcp"],capture_output=True,text=True).stdout.strip();pg=run(["docker","port",PG,"5432/tcp"],capture_output=True,text=True).stdout.strip()
  assert mongo.startswith("127.0.0.1:") and pg.startswith("127.0.0.1:")
  mongosh=["docker","exec",MONGO,"mongosh","--quiet","--username","fixture_root","--password","fixture-root-password","--authenticationDatabase","admin","--eval"]
  for _ in range(60):
   if subprocess.run(mongosh+["db.runCommand({ping:1})"],capture_output=True,timeout=5).returncode==0 and subprocess.run(["docker","exec",PG,"pg_isready","-h","127.0.0.1","-U","fixture","-d","fixture"],capture_output=True,timeout=5).returncode==0:break
   time.sleep(1)
  else:raise RuntimeError("owned native fixture readiness failed")
  run(mongosh+["const d=db.getSiblingDB('fixture');d.conservations.insertMany([{_id:ObjectId('000000010000000000000001'),model:'neutral-a',unknown:[NumberLong('9007199254740993'),null,new Date(1234567)],bin:BinData(0,'YWJj')},{_id:ObjectId('000000020000000000000002'),model:'neutral-b',x:NumberDecimal('1.234567890123456789'),empty:[],long_text:'neutral synthetic compressed BSON '.repeat(300)}])"],stdout=subprocess.DEVNULL)
  run(mongosh+["const d=db.getSiblingDB('cli_fixture');const a=d.actress.insertOne({name:'neutral'}).insertedId;let m=d.movies.insertOne({name:'neutral-movie',actresses:[a]}).insertedId;d.fulltext.insertOne({word:'neutral-word',movies:[m]});d.actress.createIndex({name:1},{unique:true});d.movies.createIndex({name:1},{unique:true});d.fulltext.createIndex({word:1},{unique:true})"],stdout=subprocess.DEVNULL)
  run(["docker","exec",PG,"createdb","-U","fixture","cli_fixture"])
  roles1=MigrationRoles(PG,pg,"fixture","audit");roles2=MigrationRoles(PG,pg,"cli_fixture","catalog")
  roles1.bootstrap();roles2.bootstrap()
  base={k:v for k,v in os.environ.items() if not k.startswith(("OP_","VPS_OP_","RAMJET__","RAMJET_GPTCHAT_","RAMJET_JAV_","JAV_MONGO_"))}
  base["GOMAXPROCS"]="2"
  mongo_uri="mongodb://fixture_root:fixture-root-password@"+mongo+"/?authSource=admin"
  with tempfile.TemporaryDirectory() as td:
   audit=td+"/audit";catalog=td+"/catalog";proof=td+"/coexist-proof"
   run(["go","build","-o",audit,"./cmd/gptchat-audit-migration"],env=base)
   run(["go","build","-o",catalog,"./cmd/jav-catalog-migration"],env=base)
   run(["go","build","-o",proof,"./cmd/synthetic-coexistence-rollback-proof"],env=base)
   run([audit,"prepare"],env=dict(base,RAMJET_GPTCHAT_MIGRATION_PG_DSN=roles1.dsn(roles1.schema_login)))
   run([catalog,"prepare"],env=dict(base,RAMJET_JAV_MIGRATION_PG_DSN=roles2.dsn(roles2.schema_login)))
   roles1.grant_and_verify();roles2.grant_and_verify()
   denied=0
   for a,b in ((roles1,roles2),(roles2,roles1)):
    for role in [a.schema_login,a.importer]+a.servers:
     a._query(role,"SELECT 1",b.database,deny=True);denied+=1
   print("actual cross-domain CONNECT denials",denied,flush=True)
   aenv=dict(base,RAMJET_GPTCHAT_MIGRATION_MONGO_URI=mongo_uri,RAMJET_GPTCHAT_MIGRATION_PG_DSN=roles1.dsn(roles1.importer))
   cenv=dict(base,RAMJET_JAV_MIGRATION_MONGO_URI=mongo_uri,RAMJET_JAV_MIGRATION_PG_DSN=roles2.dsn(roles2.importer))
   deadline=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(minutes=2)).isoformat()
   for binary,db,env in ((audit,"fixture",aenv),(catalog,"cli_fixture",cenv)):
    run([binary,"import","--source-db",db,"--quiesced-until",deadline],env=env)
    run([binary,"import","--source-db",db,"--quiesced-until",deadline],env=env)
    run([binary,"verify","--source-db",db],env=env)
   assert roles1._query("fixture","SELECT count(*) FROM ramjet_gptchat.conversations;")=="2"
   assert roles2._query(roles2.runtime,"SELECT count(object_id) FROM ramjet_jav.catalog_records;")=="3"
   run([proof],env=dict(base,OWNED_SYNTHETIC_COEXISTENCE="yes",AUDIT_FIXTURE_IMPORT_DSN=roles1.dsn(roles1.importer),AUDIT_FIXTURE_RUNTIME_DSN=roles1.dsn(roles1.runtime),SYNTHETIC_MONGO_URI=mongo_uri))
   run([catalog,"verify","--source-db","cli_fixture"],env=cenv)
   assert roles2._query(roles2.runtime,"SELECT count(object_id) FROM ramjet_jav.catalog_records;")=="3"
   print("same-cluster catalog parity unchanged after audit post-PG write and recovery proof",flush=True)
 finally:
  clean(MONGO);clean(PG)
if __name__=="__main__":main()
