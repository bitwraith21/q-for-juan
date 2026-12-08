<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schedule;
use App\Jobs\RunRecovery;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Artisan::command('queuepilot:recovery {kind : scheduled_backup or monitor}', function () {
    $kind = $this->argument('kind');
    abort_unless(in_array($kind, ['scheduled_backup', 'monitor'], true), 422);
    if (config('queuepilot.recovery') === 'disabled') {
        return;
    }
    $runs = DB::table('recovery_runs');
    if ($kind === 'monitor') {
        $overdue = ! (clone $runs)->whereIn('kind', ['backup', 'scheduled_backup'])->where('state', 'succeeded')
            ->where('finished_at', '>=', now()->subHours(config('queuepilot.overdue_hours')))->exists();
        if ($overdue && Cache::add('queuepilot-backup-overdue', true, now()->addHours(6))) {
            RunRecovery::alert('Q for Juan backup is overdue. Check the recovery worker and backup provider.');
        }
        if (! $overdue) {
            Cache::forget('queuepilot-backup-overdue');
        }
    }
    $busy = (clone $runs)->where('kind', $kind)->whereIn('state', ['pending', 'running'])->where('created_at', '>=', now()->subHours(3))->exists();
    if (! $busy) {
        $id = $runs->insertGetId(['kind' => $kind, 'created_at' => now(), 'updated_at' => now()]);
        RunRecovery::dispatch($id)->onQueue('recovery');
    }
});

Schedule::command('queuepilot:recovery scheduled_backup')->dailyAt('02:00')->timezone('Asia/Manila')->onOneServer();
Schedule::command('queuepilot:recovery monitor')->everyFifteenMinutes()->onOneServer();
