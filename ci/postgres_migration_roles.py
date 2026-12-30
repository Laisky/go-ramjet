"""Owned native PostgreSQL migration fixture roles; synthetic credentials only."""
import subprocess
from dataclasses import dataclass


@dataclass
class MigrationRoles:
    """Create independent fixture login identities with exact migration grants."""
    container: str
    address: str
    database: str
    domain: str

    def __post_init__(self):
        if self.database not in ("fixture", "cli_fixture") or self.domain not in ("audit", "catalog"):
            raise ValueError("owned synthetic fixture database/domain required")
        prefix = self.database + "_" + self.domain
        self.owner = prefix + "_owner"
        self.schema_login = prefix + "_schema"
        self.importer = prefix + "_import"
        self.runtime = prefix + "_runtime"
        self.home = prefix + "_home" if self.domain == "audit" else None
        self.servers = [self.runtime] + ([self.home] if self.home else [])
        self.schema = "ramjet_gptchat" if self.domain == "audit" else "ramjet_jav"
        self.outside = prefix + "_outside"

    def _password(self, role):
        return "fixture-pg-password" if role == "fixture" else role + "-fixture-password"

    def dsn(self, role):
        return "postgres://" + role + ":" + self._password(role) + "@" + self.address + "/" + self.database + "?sslmode=disable"

    def _query(self, role, sql, database=None, deny=False):
        """TCP login as the exact role; rollback negative probes if unexpectedly allowed."""
        database = database or self.database
        # All values are synthetic before any connection to an owned disposable container.
        command = ["docker", "exec", "-i", "-e", "PGPASSWORD=" + self._password(role),
                   self.container, "psql", "-h", "127.0.0.1", "-XqAt", "-v", "ON_ERROR_STOP=1",
                   "-v", "VERBOSITY=verbose", "-U", role, "-d", database]
        result = subprocess.run(command, input=sql, text=True, capture_output=True, timeout=20)
        if deny:
            if result.returncode == 0 or ("42501" not in result.stderr and "permission denied for database" not in result.stderr):
                raise RuntimeError("expected PostgreSQL privilege denial")
        elif result.returncode:
            raise RuntimeError("owned PostgreSQL fixture role operation failed: " + result.stderr)
        return result.stdout.strip()

    def bootstrap(self):
        logins = [self.schema_login, self.importer] + self.servers
        roles = ", ".join(logins)
        sql = ["CREATE ROLE " + self.owner + " NOLOGIN NOINHERIT;"]
        sql += ["CREATE ROLE " + role + " LOGIN NOINHERIT PASSWORD '" + self._password(role) + "';" for role in logins]
        sql += [
            f"GRANT {self.owner} TO {self.schema_login} WITH INHERIT FALSE, SET TRUE;",
            f"ALTER DATABASE {self.database} OWNER TO {self.owner};",
            f"REVOKE CONNECT,TEMP ON DATABASE {self.database} FROM PUBLIC;",
            f"GRANT CONNECT ON DATABASE {self.database} TO {roles};",
            f"ALTER ROLE {self.schema_login} IN DATABASE {self.database} SET role TO {self.owner};",
            f"CREATE DATABASE {self.outside};",
            f"REVOKE CONNECT,TEMP ON DATABASE {self.outside} FROM PUBLIC;",
        ]
        self._query("fixture", "\n".join(sql), "postgres")
        self._query("fixture", f"""REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE {self.owner} REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE {self.owner} REVOKE USAGE ON TYPES FROM PUBLIC;""")
        if self._query(self.schema_login, "SELECT current_user,session_user;") != self.owner + "|" + self.schema_login:
            raise RuntimeError("schema login did not select the NOLOGIN owner")

    def grant_and_verify(self):
        servers = ", ".join(self.servers)
        if self.domain == "audit":
            records, seal = self.schema + ".conversations", self.schema + ".migration_seal"
            seal_insert = f"INSERT INTO {seal}(schema_version,source_db,source_count,source_sha256) VALUES(1,'fixture',0,decode(repeat('00',32),'hex'))"
            records_update = f"UPDATE {records} SET payload_bson=decode('0500000000','hex')"
            runtime_grants = f"""GRANT INSERT(object_id,objectid_timestamp,payload_bson,storage_codec,raw_len) ON {records} TO {servers};
GRANT SELECT(singleton,schema_version,source_db) ON {seal} TO {servers};"""
            forbidden = [f"SELECT payload_bson FROM {records}", f"SELECT source_sha256 FROM {seal}",
                         f"UPDATE {records} SET payload_bson=decode('0500000000','hex')"]
        else:
            records, seal = self.schema + ".catalog_records", self.schema + ".snapshot_seal"
            seal_insert = f"INSERT INTO {seal}(source_db,source_version,fold_version,source_count,source_sha256) VALUES('fixture','6.0.28','fixture',0,decode(repeat('00',32),'hex'))"
            records_update = f"UPDATE {records} SET ordinal=99"
            runtime_grants = f"""GRANT SELECT(collection,object_id,ordinal,payload_bson,folded_word) ON {records} TO {servers};
GRANT SELECT(singleton,source_db,source_version,fold_version) ON {seal} TO {servers};"""
            forbidden = [f"SELECT source_count FROM {seal}", f"INSERT INTO {records}(collection,object_id,ordinal,payload_bson) VALUES('movies',decode('001122334455667788990005','hex'),2,decode('0500000000','hex'))",
                         f"UPDATE {records} SET ordinal=99"]
        self._query(self.schema_login, f"""GRANT USAGE ON SCHEMA {self.schema} TO {self.importer},{servers};
GRANT SELECT,INSERT ON {records},{seal} TO {self.importer};
{runtime_grants}
CREATE FUNCTION {self.schema}.fixture_unapproved() RETURNS integer LANGUAGE sql AS $$ SELECT 42 $$;""")
        if self._query("fixture", f"SELECT count(*) FROM pg_tables WHERE schemaname='{self.schema}' AND tableowner='{self.owner}'") != "2":
            raise RuntimeError("fixture tables not owned by the NOLOGIN schema owner")
        for role in self.servers + [self.importer]:
            identity = self._query(role, """
SELECT current_user,session_user,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls
FROM pg_roles WHERE rolname=current_user;""")
            if identity != role + "|" + role + "|f|f|f|f|f":
                raise RuntimeError("fixture login has elevated attributes or wrong identity")
            for mutation in [
                "CREATE SCHEMA fixture_forbidden",
                "CREATE TABLE public.fixture_forbidden(x int)",
                f"CREATE TABLE {self.schema}.fixture_forbidden(x int)",
                "CREATE TEMP TABLE fixture_forbidden(x int)",
                f"ALTER TABLE {records} ADD COLUMN fixture_forbidden int",
                f"DROP TABLE {records}",
                f"DELETE FROM {records}",
                f"TRUNCATE {records}",
                f"UPDATE {seal} SET source_db='changed'",
                f"SELECT {self.schema}.fixture_unapproved()",
                f"SET ROLE {self.owner}",
            ]:
                self._query(role, "BEGIN; " + mutation + "; ROLLBACK;", deny=True)
            self._query(role, "SELECT 1", self.outside, deny=True)
        for role in self.servers:
            for mutation in forbidden + [seal_insert, f"DELETE FROM {seal}", f"TRUNCATE {seal}", f"SET ROLE {self.importer}"]:
                self._query(role, "BEGIN; " + mutation + "; ROLLBACK;", deny=True)
        self._query(self.importer, "BEGIN; " + records_update + "; ROLLBACK;", deny=True)
        # Import identities are intentionally non-owner; exact prepare cannot be run with them.
        self._query(self.importer, f"BEGIN; CREATE SCHEMA IF NOT EXISTS {self.schema}; ROLLBACK;", deny=True)
