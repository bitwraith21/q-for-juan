# Deploy Q for Juan

## Local pilot

Install Docker with Compose and Node.js 24 or newer. From the project root, run:

```sh
node scripts/init-env.mjs
docker compose --profile selfhost up -d --build
docker compose exec app php artisan migrate --force
docker compose exec app php artisan db:seed --class=PilotSeeder --force
```

Open [the local pilot](http://localhost:8077/) and select **Open pilot workspace**. The gateway binds to localhost by default.

| Pilot account | Email |
| --- | --- |
| HQ administrator | `admin@qforjuan.test` |
| HQ IT | `it@qforjuan.test` |
| Manila branch manager | `manager@qforjuan.test` |
| Manila operator, counters 1 and 2 | `operator@qforjuan.test` |

The pilot password is `QforJuan-Pilot-2026`. The pilot covers four presets across Manila Central and Cebu South. Pair a Manila kiosk with `pilot-MNL-kiosk` or a Manila TV with `pilot-MNL-tv`. Use `CEB` in place of `MNL` for Cebu.

## Pair devices and manage TV playlists

1. Sign in as an HQ administrator or branch manager and select the branch. Go to **Settings → Devices → Create pairing code**. Enter a name, choose **TV display** or **Kiosk**, then select **Create code**. Use **Show code**, **Copy code**, and **Hide code** on the device row whenever you need the code again. Older devices with a hash-only code offer **Generate code** to issue a replacement. Already paired sessions keep working.
2. Open the queue app in the TV browser. From the sign-in screen choose **Pair a kiosk or TV** and enter the generated code.
3. In **Settings → Commercials**, add clips to the branch library. Upload MP4 or WebM files up to 100 MB each, or enter a direct HTTPS video link. The library has no clip-count limit. Available disk space limits uploaded storage.
4. In **Settings → Devices**, open a TV’s **Commercial playlist**, add clips, and use the arrows to arrange playback. Enable **Play commercials** and save. **Loop playlist** starts on. Turn it off for one pass. Commercials play muted so ticket announcements stay clear.
5. Use **TV display** to preview a named TV, or choose **Queue only**. A TV without a playing playlist gives the ticket number the full width. Select **Full screen** before public use.

The Compose app service stores uploads in the `tv-media` volume. For multiple web replicas, mount the same persistent media storage at `/app/storage/app/commercials` on each replica, or use a direct video URL accessible to all TVs.

Uploaded media is cached on first playback in the TV browser over HTTPS or localhost. The TV reuses that copy for later loops and reloads until the browser clears or evicts it. Replacing an upload creates a fresh media URL. Linked media follows the source website’s caching rules.

## Customize kiosk intake and review changes

1. Open **Settings → Kiosk forms**. Add or select a service such as **Deposit**, then add its fields. Use **Digits only** for account and check numbers that need to keep leading zeros. Choose which fields are required and use the arrows to change their order.
2. Save the form and publish a queue workflow for the service. Use **Preview kiosk** to try the same touchscreen flow with example data. Preview creates no tickets or saved answers.
3. Counter staff can open **View submitted details** while handling the ticket. Answers are stored encrypted. TV calls, receipts, and the audit log omit the answers.
4. Use **Audit log** to review actors, timestamps, branches, and change details. HQ staff can search across branches. Pairing-code reveals and submitted-detail reads are recorded without including those values.

## Set up a branch from an industry preset

Open **Settings → Industry setup** as an HQ administrator or branch manager. Choose an industry and review its services, workflow stages, counters, and kiosk fields. Keep the services you need, set the branch’s operating days and hours, then select **Apply preset and publish**. The starting schedule is Monday through Friday, 8:00 AM to 5:00 PM in the branch’s time zone.

The preset adds selected services and uses matching shared counters where possible. Existing service names and ticket prefixes are flagged before applying. Branch staff, devices, and previously published workflows are preserved. Review the published workflows, assign counter staff, and use **Kiosk preview** before opening the branch to customers. Each application appears in the audit log.

## Headquarters Linux over a private network

1. Use a Linux server reachable from branch VPNs or private links. Point organization DNS at its private IP. Open HTTPS to the branch network and limit administration to the management network. The database, Redis, FPM, and Reverb use the internal Compose network.
2. Run `node scripts/init-env.mjs`. Set `APP_ENV=production`, `APP_DEBUG=false`, `QUEUE_DEMO=false`, `APP_URL=https://queue.internal.example`, `SESSION_SECURE_COOKIE=true`, and `REVERB_ALLOWED_ORIGINS=queue.internal.example`. Set `SITE_ADDRESS=queue.internal.example`, `SITE_BIND=10.0.0.10:80`, and `TLS_BIND=10.0.0.10:443` with your own host and IP. Keep the app key, PostgreSQL password, and Reverb secret in the organization’s secret manager.
3. If using the included private HTTPS overlay, distribute and trust the Caddy root CA on staff and device browsers through normal device management. Keep the Caddy data volume backed up. An organization-managed TLS reverse proxy is also supported. Preserve the host header and WebSocket upgrade on `/app/*`.
4. Configure SMTP and set `RECOVERY_ALERT_TO` to the IT alert address. Route warning and critical container logs to independent monitoring. Set the desired backup lateness threshold with `RECOVERY_OVERDUE_HOURS`.
5. Create an encrypted S3 repository in a separate account or site. Set `PGBACKREST_REPO2_PATH`, `PGBACKREST_REPO2_S3_BUCKET`, `PGBACKREST_REPO2_S3_ENDPOINT`, `PGBACKREST_REPO2_S3_REGION`, `PGBACKREST_REPO2_S3_KEY`, `PGBACKREST_REPO2_S3_KEY_SECRET`, `PGBACKREST_REPO2_CIPHER_TYPE=aes-256-cbc`, `PGBACKREST_REPO2_CIPHER_PASS`, and `PGBACKREST_REPO2_RETENTION_FULL`. Set local retention with `BACKUP_RETENTION_FULL`. Keep encryption material independently available to recovery staff. The off-site overlay enables network access for that repository.
6. Start and initialize the production stack. Provision other staff and devices in **Settings** using the initial HQ administrator account.

```sh
docker compose -f compose.yaml -f compose.private.yaml -f compose.offsite.yaml --profile selfhost up -d --build
docker compose -f compose.yaml -f compose.private.yaml -f compose.offsite.yaml exec app php artisan migrate --force
docker compose -f compose.yaml -f compose.private.yaml -f compose.offsite.yaml exec app php artisan queuepilot:admin it-admin@example.org
```

Sign in with an HQ IT account and confirm **Back up now** succeeds in both repositories. Verify SMTP alerts and an off-site isolated restore before the first branch uses the system. Allow outbound HTTPS from the PostgreSQL and agent containers to the off-site endpoint. Size the repositories and test volume for retention, full database restores, and WAL growth.

## Managed cloud PostgreSQL

The included cloud adapter targets Amazon RDS for PostgreSQL DB instances. Keep the application, managed PostgreSQL, and private backup test subnet in the same deployment region. Enable encryption and RDS automated backups with the organization’s retention period. Configure a cross-account or cross-region copy policy to meet your recovery objectives. Use the container images behind your cloud load balancer or deploy the Compose services on a cloud Linux host.

- Set `DB_HOST` to the RDS private endpoint, `DB_SSLMODE=verify-full`, and `PGSSLROOTCERT=/etc/ssl/rds-ca.pem`. The cloud overlay mounts the CA bundle from `RDS_CA_FILE`. Set `DB_USERNAME`, `DB_DATABASE`, and `DB_PASSWORD` to the deployed application role.
- Set `RECOVERY_DRIVER=cloud`, `RECOVERY_CLOUD_COMMAND=/app/docker/rds-recovery.py`, `AWS_DEFAULT_REGION`, `AWS_RDS_INSTANCE`, `AWS_RDS_TEST_SUBNET_GROUP`, `AWS_RDS_TEST_SECURITY_GROUP`, `AWS_RDS_CA=/etc/ssl/rds-ca.pem`, and `RDS_CA_FILE` to the trusted bundle on the host. Scope the test subnet and security group to verification traffic from the recovery worker. Restore verification connects directly to the isolated endpoint.
- Give the recovery worker a dedicated workload identity with permission to describe its database and backups, create tagged snapshots and isolated instances, and wait for them. Give the operators responsible for cleanup separate permissions. Configure AWS Backup or a provider lifecycle policy for manual snapshots and review test instance costs after drills.
- Keep the `selfhost` profile disabled. Run `docker compose -f compose.yaml -f compose.cloud.yaml up -d --build`, then run the migration and initial-admin commands through the cloud stack. Keep the production demo flag off.

The adapter records RDS’s provider-reported latest restorable time and verifies clone contents before marking a restore successful. Test these actions with your own RDS account, IAM policy, certificates, and storage class before deploying. [Amazon RDS point-in-time recovery](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html)

## Pilot and acceptance

The local tests create disposable sample data. Run them against a disposable pilot with PostgreSQL, Redis, Reverb, and the pgBackRest agent running:

```sh
node tests/pilot.mjs
node tests/recovery-drill.mjs
```

Start with real intake, handoff, refund or payment, and accessibility workflows from two pilot branches. Include priority verification, stage transfers, counter pauses, public announcement privacy, local printing, and VPN interruption in sign-off. Keep a manual incident log while connectivity is being exercised.

Before nationwide rollout, obtain peak ticket rates, active counter counts, branch mixes, TV connections, and expected outage patterns from the pilot. Replay representative HTTPS traffic at peak and at an agreed burst level. Measure p95 issue/call latency, branch lock wait, database connection saturation, Reverb fan-out latency, reconnect time, and error rates. Test a hot branch with concurrent calls separately. Exercise restore time at production-equivalent volume and validate off-site recovery, retention, and delegated IT access. Record acceptance thresholds and results with operations and IT.

Set `PILOT_BURST` to an integer from 1 to 500 when running `tests/pilot.mjs` to exercise simultaneous local ticket issuance and print p95 latency. Use your measured branch traffic to set the production load-test target.
