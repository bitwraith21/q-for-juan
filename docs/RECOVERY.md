# Backup and recovery runbook

## Normal operation

The self-hosted agent runs full pgBackRest backups. PostgreSQL continuously archives WAL. A periodic monitor forces and confirms an archived WAL segment before updating the latest recoverable time. The HQ IT screen displays successful backups, recoverable time, and job history. The scheduler requests a backup at 02:00 Asia/Manila. It logs a critical alert and optionally emails IT when a scheduled backup fails or becomes overdue. Use separate host monitoring to detect an unavailable scheduler, worker, archiver, database, or SMTP server.

Keep the release source and lockfiles, Compose overlays, database-image version, Caddy configuration and private CA, and deployment environment in the recovery inventory. Store app and repository keys in an independent vault. Encrypt any configuration export before moving it off-site, and record its checksum and release identifier. For example, on Linux with an organization-managed age recipient:

```sh
tar -czf - .env compose.yaml compose.private.yaml compose.offsite.yaml docker composer.lock package-lock.json \
  | age -r "$QUEUE_RECOVERY_RECIPIENT" -o qforjuan-config.tar.gz.age
sha256sum qforjuan-config.tar.gz.age
```

Keep this encrypted artifact and its inventory outside the PostgreSQL server. Redis contains disposable sessions and queue work. Treat the authoritative state as PostgreSQL data. Assume unsent jobs and active WebSocket sessions need to reconnect or be reviewed after recovery.

PostgreSQL backups preserve TV settings and references. Add the `tv-media` volume to your encrypted off-site file backups if you upload commercials. Retain older uploads alongside the database recovery points that can reference them. With the app running, export the media separately:

```sh
docker compose exec -T app tar -C /app/storage/app/commercials -czf - . \
  | age -r "$QUEUE_RECOVERY_RECIPIENT" -o qforjuan-tv-media.tar.gz.age
```

Restore the corresponding encrypted archive into the replacement app’s media volume before opening that environment to its TVs. For linked commercials, keep the source video available at its configured address.

Retain the deployment’s Laravel `APP_KEY` in the recovery vault. Stored kiosk answers and revealable device pairing codes use it for encryption.

## Verify recovery in isolation

1. Record the incident time and work out the desired recovery point. Confirm the selected time lies within the archive and precedes the bad change. Record the most recent confirmed recoverable time and establish the potential data-loss window.
2. In **Backup and Recovery**, request a test restore by backup or by timestamp. The self-hosted agent creates a new test directory and starts the restored server on a private Unix socket while it runs verification. RDS creates a private test instance using the dedicated test network.
3. If the application database is unavailable, use the self-hosted offline command below. Use your actual project name and include your usual off-site overlay to use repository `2`. Use a fresh test name each time. Recovery container settings come from the release configuration and restored secrets.

```sh
docker compose --profile selfhost run --rm --no-deps recovery-agent restore-test incident-20261207 time 2026-12-07T03:20:00Z 1
docker compose --profile selfhost run --rm --no-deps recovery-agent restore-test snapshot-20261207 backup 20261207-020000F 1
```

For managed RDS, use **Automated backups → Restore to point in time** (or **Snapshots → Restore snapshot**) in the AWS console. Enter a new identifier and select the test subnet group and test security group. Leave public access disabled. Verify the test instance identity before opening a direct read-only PostgreSQL connection. [RDS restore instructions](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html)

4. Compare restored branch settings, stage assignments and workflow versions, users and roles, waiting/called tickets and their priority verification, and audit history to a known-good checkpoint or operational exports. Confirm the sample ticket issue/call lifecycle against the restored data in an isolated pilot app if required. Record the restored timestamp and the time until verification succeeded.

## Cutover and reconciliation

1. Get the designated HQ IT approver’s explicit sign-off and schedule a maintenance window with branches. Mark the service unavailable with `php artisan down` using the shared maintenance cache, confirm maintenance at the gateway, and pause job workers and schedules. Ask branches to retain paper tickets and call records from the recovery window. Record the freeze time.
2. Preserve the old database and an inventory of its configuration. If accessible, take a final snapshot and export tickets, visits, changes, and audit events created after the chosen recovery point. For self-hosting, prepare a separately named PostgreSQL service from the verified test data or perform the same restore onto a new host using a distinct data volume. The test directory from the agent is under the `pg-test` volume. Keep the old production volume available for rollback. Configure archiving on the new instance with a separate initialized backup stanza or repository prefix.
3. Reconcile affected tickets with branch leads using the exports, printouts, and manual records. Match branch, business date, ticket number, original service, and issue time. Reissue an outstanding ticket through reception with a fresh number if it was lost. Record the old/new number and any priority verification in the incident log. Document duplicate calls, completions, or cancellations from the recovery window. Handle counter assignments and abandoned claims explicitly. Avoid replaying raw writes or merging post-incident rows wholesale.
4. Point the application and workers at the approved database endpoint. Start services in maintenance mode and verify the new target, HTTPS, database health, audit access, and representative permissions. Re-pair devices issued or revoked in the recovery window if required. Confirm archive and backup health on the new timeline before reopening. Resume workers and digital operations after sign-off.
5. If rollback is required, pause writes again, preserve any new writes on the replacement, restore the old database endpoint and release configuration, and rerun connectivity and permission checks. Reconcile tickets issued since cutover before reopening. Retain both datasets and incident notes until operations and IT sign off.

## Exercises and timing

Run the local acceptance drill on a disposable pilot. It creates a full backup, inserts a recoverable marker, captures a timestamp, inserts a later marker, deletes the recoverable marker in the pilot, and verifies the results in an isolated database. It reports the observed backup time, restore-and-verification time, selected recovery point, simulated data-loss window, and post-target rows omitted by recovery. The recovery time measured here ends at successful isolated verification. Include incident detection, approvals, transfer, and re-opening time when measuring production recovery.
