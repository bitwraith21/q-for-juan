#!/usr/bin/env python3
"""Managed backup adapter for Amazon RDS PostgreSQL DB instances."""

from datetime import datetime, timezone
import json
import os
import re
import subprocess
import sys


def invoke(arguments, *, environment=None, sql=None):
    result = subprocess.run(arguments, check=True, stdout=subprocess.PIPE, text=True,
                            input=sql, env=environment, timeout=5400)
    return result.stdout.strip()


def aws(*arguments):
    return invoke(["aws", "rds", *arguments, "--output", "json"])


def instance(identifier):
    response = json.loads(aws("describe-db-instances", "--db-instance-identifier", identifier))
    return response["DBInstances"][0]


def verify(endpoint, source):
    if endpoint["Address"] == source["Endpoint"]["Address"]:
        raise ValueError("Refusing to verify the live endpoint.")
    environment = dict(os.environ, PGHOST=endpoint["Address"], PGPORT=str(endpoint["Port"]),
                       PGUSER=os.environ["DB_USERNAME"], PGPASSWORD=os.environ["DB_PASSWORD"],
                       PGDATABASE=os.environ["DB_DATABASE"], PGSSLMODE="verify-full",
                       PGSSLROOTCERT=os.environ["AWS_RDS_CA"], PGCONNECT_TIMEOUT="10")
    query = """
        BEGIN READ ONLY;
        SELECT json_build_object(
            'branch_settings', (SELECT count(*) FROM branches),
            'service_workflows', (SELECT count(*) FROM workflows),
            'stages', (SELECT count(*) FROM stages),
            'users', (SELECT count(*) FROM users),
            'roles', (SELECT coalesce(json_object_agg(role, total), '{}'::json) FROM (SELECT role, count(*) AS total FROM users GROUP BY role) r),
            'tickets', (SELECT count(*) FROM tickets),
            'priority_status', (SELECT coalesce(json_object_agg(verification, total), '{}'::json) FROM (SELECT verification, count(*) AS total FROM tickets WHERE priority = 'senior' GROUP BY verification) p),
            'audit_events', (SELECT count(*) FROM audit_events)
        );
        ROLLBACK;
    """
    return json.loads(invoke(["psql", "-XqAt", "-v", "ON_ERROR_STOP=1"], environment=environment, sql=query))


def run(task):
    identifier = os.environ["AWS_RDS_INSTANCE"]
    source = instance(identifier)
    task_id = int(task["id"])
    kind = task["kind"]
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    if kind == "monitor":
        recovery = source.get("LatestRestorableTime")
        if not recovery or not source["BackupRetentionPeriod"]:
            raise ValueError("RDS automated backups have not produced a recovery point.")
        return {"recoverable_at": recovery, "detail": "RDS latest restorable time confirmed."}
    if kind == "backup":
        label = f"qf-backup-{task_id}-{stamp}"
        aws("create-db-snapshot", "--db-instance-identifier", identifier, "--db-snapshot-identifier", label)
        aws("wait", "db-snapshot-completed", "--db-snapshot-identifier", label)
        return {"backup_label": label, "recoverable_at": instance(identifier).get("LatestRestorableTime"),
                "detail": f"RDS snapshot {label} is available."}
    if kind != "restore":
        raise ValueError("Unsupported recovery action.")
    target = f"qf-test-{task_id}-{stamp}"
    group = os.environ["AWS_RDS_TEST_SUBNET_GROUP"]
    security = os.environ["AWS_RDS_TEST_SECURITY_GROUP"]
    if group == source["DBSubnetGroup"]["DBSubnetGroupName"] or security in {item["VpcSecurityGroupId"] for item in source["VpcSecurityGroups"]}:
        raise ValueError("Use the dedicated test subnet group and test security group.")
    network = ["--db-subnet-group-name", group, "--vpc-security-group-ids", security, "--no-publicly-accessible"]
    tags = ["--tags", "Key=Application,Value=qforjuan", "Key=Purpose,Value=isolated-recovery"]
    if task.get("target_at"):
        restore_time = datetime.fromisoformat(task["target_at"]).astimezone(timezone.utc)
        aws("restore-db-instance-to-point-in-time", "--source-db-instance-identifier", identifier,
            "--target-db-instance-identifier", target, "--restore-time", restore_time.isoformat(), *network, *tags)
    else:
        label = task["backup_label"]
        if not re.fullmatch(r"qf-backup-[0-9]+-[0-9]{14}", label):
            raise ValueError("The snapshot identifier is not a Q for Juan backup.")
        snapshot = json.loads(aws("describe-db-snapshots", "--db-snapshot-identifier", label))["DBSnapshots"][0]
        if snapshot["DBInstanceIdentifier"] != identifier:
            raise ValueError("The snapshot belongs to a different database.")
        aws("restore-db-instance-from-db-snapshot", "--db-instance-identifier", target,
            "--db-snapshot-identifier", label, *network, *tags)
    aws("wait", "db-instance-available", "--db-instance-identifier", target)
    restored = instance(target)
    if restored["PubliclyAccessible"] or restored["DBInstanceIdentifier"] == identifier:
        raise ValueError("The restored database is not isolated.")
    return {"detail": json.dumps({"isolated_instance": target, "verified": verify(restored["Endpoint"], source)})}


try:
    print(json.dumps({"ok": True, **run(json.load(sys.stdin))}))
except (ValueError, KeyError, OSError, subprocess.SubprocessError) as error:
    print(str(error), file=sys.stderr)
    print(json.dumps({"ok": False, "detail": "RDS recovery failed. Check the worker logs and RDS events."}))
