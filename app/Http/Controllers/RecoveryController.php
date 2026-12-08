<?php

namespace App\Http\Controllers;

use App\Jobs\RunRecovery;
use App\Support\Access;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class RecoveryController
{
    public function index(Request $request)
    {
        abort_unless($request->user()->role === 'hq_it', 403);
        $runs = DB::table('recovery_runs');
        $last = (clone $runs)->whereIn('kind', ['backup', 'scheduled_backup'])->where('state', 'succeeded')->orderByDesc('finished_at')->first();
        $recoverable = (clone $runs)->where('state', 'succeeded')->whereNotNull('recoverable_at')->max('recoverable_at');

        return response()->json([
            'driver' => config('queuepilot.recovery'), 'last_backup' => $last, 'recoverable_at' => $recoverable,
            'runs' => (clone $runs)->where(fn ($query) => $query->where('kind', '!=', 'monitor')->orWhere('state', 'failed'))->orderByDesc('id')->limit(50)->get(),
            'backups' => $runs->whereIn('kind', ['backup', 'scheduled_backup'])->where('state', 'succeeded')
                ->whereNotNull('backup_label')->orderByDesc('id')->limit(50)->get(['backup_label', 'finished_at']),
        ])->header('Cache-Control', 'no-store');
    }

    public function store(Request $request)
    {
        abort_unless($request->user()->role === 'hq_it', 403);
        abort_if(config('queuepilot.recovery') === 'disabled', 409, 'A recovery provider has not been configured.');
        $input = $request->validate([
            'kind' => 'required|in:backup,restore', 'backup_label' => 'nullable|string|max:80|regex:/^[a-zA-Z0-9-]+$/',
            'target_at' => 'nullable|date|before:now',
        ]);
        if ($input['kind'] === 'restore') {
            $selection = (int) isset($input['backup_label']) + (int) isset($input['target_at']);
            abort_unless($selection === 1, 422, 'Select a backup or enter a recovery timestamp.');
            if (isset($input['backup_label'])) {
                abort_unless(DB::table('recovery_runs')->whereIn('kind', ['backup', 'scheduled_backup'])->where('state', 'succeeded')
                    ->where('backup_label', $input['backup_label'])->exists(), 422, 'The selected backup is not in the successful backup history.');
            }
        } else {
            $input = ['kind' => 'backup'];
        }
        if (isset($input['target_at'])) {
            $input['target_at'] = \Illuminate\Support\Carbon::parse($input['target_at'])->utc();
        }
        DB::transaction(function () use ($request, $input) {
            $id = DB::table('recovery_runs')->insertGetId($input + ['user_id' => $request->user()->id, 'created_at' => now(), 'updated_at' => now()]);
            Access::audit(null, 'recovery_requested', $request->user()->id, details: ['run_id' => $id, 'kind' => $input['kind']]);
            RunRecovery::dispatch($id)->onQueue('recovery')->afterCommit();
        });

        return response()->json(['message' => 'Recovery job queued.'], 202);
    }
}
