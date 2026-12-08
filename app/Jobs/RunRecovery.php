<?php

namespace App\Jobs;

use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Process;
use RuntimeException;
use Throwable;

final class RunRecovery implements ShouldQueue
{
    use Queueable;

    public int $timeout = 7200;

    public int $tries = 1;

    public function __construct(public int $id) {}

    public function handle(): void
    {
        $query = DB::table('recovery_runs')->where('id', $this->id);
        if (! (clone $query)->where('state', 'pending')->update(['state' => 'running', 'started_at' => now(), 'updated_at' => now()])) {
            return;
        }
        $run = $query->first();
        $input = [
            'id' => $run->id, 'kind' => $run->kind === 'scheduled_backup' ? 'backup' : $run->kind,
            'backup_label' => $run->backup_label, 'target_at' => $run->target_at,
        ];
        try {
            $result = match (config('queuepilot.recovery')) {
                'pgbackrest' => $this->agent($input),
                'cloud' => $this->cloud($input),
                default => throw new RuntimeException('Recovery provider is disabled.'),
            };
            if (! ($result['ok'] ?? false)) {
                throw new RuntimeException($result['detail'] ?? 'Recovery provider reported failure.');
            }
            $query->update([
                'state' => 'succeeded', 'backup_label' => $result['backup_label'] ?? $run->backup_label,
                'recoverable_at' => $run->kind !== 'restore' ? ($result['recoverable_at'] ?? null) : null,
                'result' => $result['detail'] ?? null, 'finished_at' => now(), 'updated_at' => now(),
            ]);
        } catch (Throwable $error) {
            $this->failed($error);
        }
    }

    public function failed(Throwable $error): void
    {
        $query = DB::table('recovery_runs')->where('id', $this->id);
        $run = $query->first();
        if (! $run || ! in_array($run->state, ['running', 'pending'], true)) {
            return;
        }
        $detail = mb_substr($error->getMessage(), 0, 3000);
        $query->update(['state' => 'failed', 'result' => $detail, 'finished_at' => now(), 'updated_at' => now()]);
        if (in_array($run->kind, ['scheduled_backup', 'monitor'], true)) {
            self::alert("Queue recovery job {$run->id} failed. View Backup and Recovery for details.");
        }
    }

    public static function alert(string $message): void
    {
        Log::critical($message);
        if ($address = config('queuepilot.alert_to')) {
            Mail::raw($message, fn ($mail) => $mail->to($address)->subject('Q for Juan backup alert'));
        }
    }

    private function agent(array $input): array
    {
        $base = rtrim(config('queuepilot.spool'), '/').'/'.$input['id'];
        $temporary = $base.'.tmp';
        if (file_put_contents($temporary, json_encode($input, JSON_THROW_ON_ERROR), LOCK_EX) === false
            || ! rename($temporary, $base.'.request')) {
            throw new RuntimeException('Could not submit the recovery request to the agent.');
        }
        $deadline = time() + 6900;
        do {
            clearstatcache(true, $base.'.result');
            if (is_file($base.'.result')) {
                $result = json_decode(file_get_contents($base.'.result'), true, flags: JSON_THROW_ON_ERROR);
                unlink($base.'.request');
                return $result;
            }
            sleep(2);
        } while (time() < $deadline);

        throw new RuntimeException('The recovery agent did not respond before the deadline.');
    }

    private function cloud(array $input): array
    {
        $command = config('queuepilot.cloud_command');
        if (! $command || ! is_executable($command)) {
            throw new RuntimeException('The managed backup adapter is missing.');
        }
        $result = Process::timeout(6900)->input(json_encode($input, JSON_THROW_ON_ERROR))->run([$command]);
        if ($result->failed()) {
            throw new RuntimeException('The managed recovery adapter failed. Check its worker logs and provider events.');
        }

        return json_decode($result->output(), true, flags: JSON_THROW_ON_ERROR);
    }
}
