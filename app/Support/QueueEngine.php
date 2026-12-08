<?php

namespace App\Support;

use App\Events\QueueChanged;
use Closure;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;

final class QueueEngine
{
    public static function command(object $branch, string $key, ?int $actor, ?int $device, string $action, array $input, Closure $run): array
    {
        return DB::transaction(function () use ($branch, $key, $actor, $device, $action, $input, $run) {
            // Every mutation that affects ordering takes this lock before reading the queue.
            DB::table('branches')->lockForUpdate()->find($branch->id);
            ksort($input);
            $fingerprint = hash('sha256', json_encode([$actor, $device, $action, $input], JSON_THROW_ON_ERROR));
            $previous = DB::table('queue_commands')->where('branch_id', $branch->id)->where('key', $key)->first();
            if ($previous) {
                abort_unless(hash_equals($previous->fingerprint, $fingerprint), 409, 'This request key has already been used.');

                return json_decode($previous->response, true, flags: JSON_THROW_ON_ERROR);
            }
            $response = $run();
            DB::table('queue_commands')->insert([
                'branch_id' => $branch->id, 'key' => $key, 'fingerprint' => $fingerprint,
                'response' => json_encode($response, JSON_THROW_ON_ERROR),
            ]);
            QueueChanged::dispatch($branch->id);

            return $response;
        }, 3);
    }

    public static function workflow(int $service): ?object
    {
        return DB::table('workflows')->where('service_id', $service)->orderByDesc('version')->first();
    }

    public static function open(?object $workflow, object $branch): bool
    {
        if (! $workflow) {
            return false;
        }
        $local = now($branch->timezone);
        $periods = json_decode($workflow->hours, true)[$local->dayOfWeekIso] ?? [];
        foreach ($periods as [$opens, $closes]) {
            if ($local->format('H:i') >= $opens && $local->format('H:i') < $closes) {
                return true;
            }
        }

        return false;
    }

    public static function issue(object $branch, int $serviceId, string $priority, ?int $actor, ?int $device, array $answers = [], ?int $formRevision = null): array
    {
        $service = DB::table('services')->where('branch_id', $branch->id)->whereNull('archived_at')->find($serviceId) ?? abort(404);
        $workflow = self::workflow($serviceId);
        abort_unless(self::open($workflow, $branch), 409, 'This service is closed for new tickets.');
        abort_if($formRevision !== null && $formRevision !== (int) $service->kiosk_revision, 409, 'The kiosk form changed. Review the fields and try again.');
        $kioskAnswers = KioskForm::answers(KioskForm::fields($service->kiosk_fields), $answers);
        $settings = DB::table('priority_settings')->find(1);
        abort_if($priority === 'senior' && (! $workflow->senior_enabled || ! $settings->enabled), 422, 'Senior Priority is unavailable for this service.');
        $stage = DB::table('stages')->where('workflow_id', $workflow->id)->orderBy('position')->first();
        $day = now($branch->timezone)->toDateString();
        $sequence = DB::table('ticket_sequences')->where('service_id', $serviceId)->where('business_date', $day);
        $next = (int) $sequence->value('last_number');
        do {
            $number = $service->prefix.'-'.str_pad((string) ++$next, 3, '0', STR_PAD_LEFT);
        } while (DB::table('tickets')->where('branch_id', $branch->id)->where('number', $number)->whereIn('state', ['waiting', 'called', 'serving'])->exists());
        DB::table('ticket_sequences')->updateOrInsert(['service_id' => $serviceId, 'business_date' => $day], ['last_number' => $next]);
        $verification = match (true) {
            $priority === 'regular' => 'not_applicable',
            (bool) $settings->verification_required => 'pending',
            default => 'not_required',
        };
        $ticket = DB::table('tickets')->insertGetId([
            'branch_id' => $branch->id, 'issued_service_id' => $serviceId, 'service_id' => $serviceId,
            'workflow_id' => $workflow->id, 'stage_id' => $stage->id, 'business_date' => $day,
            'number' => $number, 'state' => 'waiting', 'priority' => $priority,
            'verification' => $verification, 'created_at' => now(),
            'kiosk_answers' => $kioskAnswers ? Crypt::encryptString(json_encode($kioskAnswers, JSON_THROW_ON_ERROR)) : null,
        ]);
        self::visit($ticket, $serviceId, $stage->id);
        Access::audit($branch->id, 'issued', $actor, $device, $ticket, details: [
            'priority' => $priority, 'verification' => $verification, 'kiosk_revision' => $service->kiosk_revision, 'field_count' => count($kioskAnswers),
        ]);

        return ['ticket' => ['id' => $ticket, 'number' => $number, 'service' => $service->name, 'branch' => $branch->name, 'issued_at' => now()->toIso8601String()]];
    }

    public static function call(object $branch, object $counter, int $actor): array
    {
        abort_unless($counter->is_open, 409, 'Open the counter before calling a ticket.');
        abort_if(self::active($counter)->exists(), 409, 'Finish or release the active ticket first.');
        $senior = "tickets.priority = 'senior' AND tickets.verification IN ('verified', 'not_required') AND stages.senior_enabled AND workflows.senior_enabled";
        if (! DB::table('priority_settings')->where('id', 1)->value('enabled')) {
            $senior = '1 = 0';
        }
        $eligible = DB::table('tickets')
            ->join('ticket_visits as visit', fn ($join) => $join->on('visit.ticket_id', '=', 'tickets.id')->whereNull('visit.ended_at'))
            ->join('stages', 'stages.id', '=', 'tickets.stage_id')
            ->join('workflows', 'workflows.id', '=', 'tickets.workflow_id')
            ->join('counter_stage as assigned', 'assigned.stage_id', '=', 'tickets.stage_id')
            ->where('assigned.counter_id', $counter->id)->where('tickets.branch_id', $branch->id)->where('tickets.state', 'waiting');
        if ($counter->senior_only) {
            $eligible->whereRaw($senior);
        }
        $ticket = $eligible->orderByRaw("CASE WHEN ($senior) THEN 0 ELSE 1 END")
            ->orderBy('visit.queued_at')->orderBy('visit.id')->first('tickets.*');
        if (! $ticket) {
            return ['message' => 'No eligible tickets are waiting at this counter.'];
        }
        DB::table('tickets')->where('id', $ticket->id)->update(['state' => 'called', 'counter_id' => $counter->id]);
        self::openVisit($ticket->id)->update(['called_at' => now(), 'counter_id' => $counter->id]);
        self::announce($branch->id, $ticket, $counter);
        Access::audit($branch->id, 'called', $actor, ticket: $ticket->id, details: ['counter_id' => $counter->id]);

        return ['message' => 'Called '.$ticket->number.'.'];
    }

    public static function act(object $branch, object $counter, int $actor, array $input): array
    {
        $action = $input['action'];
        $reason = $input['reason'] ?? null;
        if (in_array($action, ['open', 'pause'], true)) {
            DB::table('counters')->where('id', $counter->id)->update(['is_open' => $action === 'open']);
            Access::audit($branch->id, 'counter_'.$action, $actor, reason: $reason, details: ['counter_id' => $counter->id]);

            return ['message' => $action === 'open' ? 'Counter opened.' : 'Counter paused.'];
        }
        if ($action === 'call') {
            return self::call($branch, $counter, $actor);
        }
        $ticket = self::active($counter)->where('id', $input['ticket_id'] ?? 0)->first()
            ?? abort(409, 'The active ticket changed. Refresh and try again.');
        $details = ['counter_id' => $counter->id, 'stage_id' => $ticket->stage_id, 'service_id' => $ticket->service_id];
        if ($action === 'recall') {
            self::announce($branch->id, $ticket, $counter);
        } elseif ($action === 'start') {
            abort_unless($ticket->state === 'called', 409, 'This ticket has already started.');
            DB::table('tickets')->where('id', $ticket->id)->update(['state' => 'serving']);
            self::openVisit($ticket->id)->update(['started_at' => now()]);
        } else {
            $details += self::advance($branch, $ticket, $action, $input['service_id'] ?? null);
        }
        Access::audit($branch->id, $action, $actor, ticket: $ticket->id, reason: $reason, details: $details);

        return ['message' => 'Updated '.$ticket->number.'.'];
    }

    private static function advance(object $branch, object $ticket, string $action, ?int $destination): array
    {
        $updates = ['counter_id' => null];
        $next = null;
        if ($action === 'complete') {
            abort_unless($ticket->state === 'serving', 409, 'Start service before completing the stage.');
            $position = DB::table('stages')->where('id', $ticket->stage_id)->value('position');
            $next = DB::table('stages')->where('workflow_id', $ticket->workflow_id)->where('position', '>', $position)->orderBy('position')->first();
        }
        if ($action === 'transfer') {
            abort_if($destination === $ticket->service_id, 422, 'Choose another service.');
            $service = DB::table('services')->where('branch_id', $branch->id)->whereNull('archived_at')->find($destination) ?? abort(404);
            $workflow = self::workflow($service->id) ?? abort(422, 'The destination has no published workflow.');
            $next = DB::table('stages')->where('workflow_id', $workflow->id)->orderBy('position')->first();
            $updates += ['workflow_id' => $workflow->id, 'service_id' => $service->id];
        }
        if ($next || $action === 'return') {
            $updates += ['state' => 'waiting', 'stage_id' => $next?->id ?? $ticket->stage_id];
        } else {
            $updates += ['state' => match ($action) {
                'complete' => 'completed',
                'no_show' => 'no_show',
                'cancel' => 'cancelled',
            }, 'finished_at' => now()];
        }
        abort_if($action === 'no_show' && $ticket->state !== 'called', 409, 'No-show can only be recorded before service begins.');
        self::openVisit($ticket->id)->update(['ended_at' => now(), 'outcome' => $updates['state'] === 'completed' ? 'completed' : $action]);
        DB::table('tickets')->where('id', $ticket->id)->update($updates);
        if ($updates['state'] === 'waiting') {
            self::visit($ticket->id, $updates['service_id'] ?? $ticket->service_id, $updates['stage_id']);
        }

        return array_intersect_key($updates, array_flip(['state', 'stage_id', 'service_id', 'workflow_id']));
    }

    public static function waiting(object $branch, int $actor, array $input, ?object $counter): array
    {
        $query = DB::table('tickets')->where('branch_id', $branch->id)->where('state', 'waiting');
        if ($counter) {
            $query->whereIn('stage_id', DB::table('counter_stage')->where('counter_id', $counter->id)->select('stage_id'));
        }
        $ticket = $query->find($input['ticket_id']) ?? abort(409, 'The ticket is no longer waiting for this counter.');
        if ($input['action'] === 'cancel') {
            self::advance($branch, $ticket, 'cancel', null);
            Access::audit($branch->id, 'cancel', $actor, ticket: $ticket->id, reason: $input['reason']);
        } else {
            $priority = $input['priority'];
            $verification = $priority === 'regular' ? 'not_applicable' : $input['verification'];
            DB::table('tickets')->where('id', $ticket->id)->update(compact('priority', 'verification'));
            Access::audit($branch->id, 'priority_changed', $actor, ticket: $ticket->id, reason: $input['reason'], details: [
                'before' => ['priority' => $ticket->priority, 'verification' => $ticket->verification],
                'after' => compact('priority', 'verification'),
            ]);
        }

        return ['message' => 'Updated '.$ticket->number.'.'];
    }

    private static function announce(int $branch, object $ticket, object $counter): void
    {
        DB::table('public_calls')->insert(['branch_id' => $branch, 'number' => $ticket->number, 'counter' => $counter->name, 'called_at' => now()]);
    }

    private static function active(object $counter): Builder
    {
        return DB::table('tickets')->where('counter_id', $counter->id)->whereIn('state', ['called', 'serving']);
    }

    private static function openVisit(int $ticket): Builder
    {
        return DB::table('ticket_visits')->where('ticket_id', $ticket)->whereNull('ended_at');
    }

    private static function visit(int $ticket, int $service, int $stage): void
    {
        DB::table('ticket_visits')->insert(['ticket_id' => $ticket, 'service_id' => $service, 'stage_id' => $stage, 'queued_at' => now()]);
    }
}
