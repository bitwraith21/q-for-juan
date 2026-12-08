# Q for Juan

Q for Juan is a branch queue management system for one organization. It uses Laravel 13, React, TypeScript, Inertia, PostgreSQL, Redis, Laravel Reverb, and Echo.

The pilot includes Manila Central and Cebu South. It covers all four queue presets and includes staff, kiosk, and TV views, Senior Priority verification, versioned workflows, consolidated reporting, and backup and test recovery for HQ IT.

## Start a local pilot

```sh
node scripts/init-env.mjs
docker compose --profile selfhost up -d --build
docker compose exec app php artisan migrate --force
docker compose exec app php artisan db:seed --class=PilotSeeder --force
```

Open [the pilot workspace](http://localhost:8077/) on the Docker host. Select **Open pilot workspace** for the HQ administrator view.

- [Deployment and pilot acceptance](docs/DEPLOYMENT.md)
- [Backup, restore, and maintenance cutover](docs/RECOVERY.md)
- [Local acceptance results](docs/ACCEPTANCE.md)

## Local checks

```sh
npm ci
npx tsc --noEmit
npm run build
node tests/pilot.mjs
node tests/recovery-drill.mjs
```

The acceptance scripts use the local pilot. Run them on disposable data. The recovery drill deliberately deletes only the sample marker it creates and verifies its recovery in an isolated database.
