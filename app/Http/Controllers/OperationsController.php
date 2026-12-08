<?php

namespace App\Http\Controllers;

use App\Support\Access;
use App\Support\KioskForm;
use App\Support\QueueEngine;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Broadcast;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Inertia\Inertia;

final class OperationsController
{
    public function home(Request $request)
    {
        $user = $request->user();
        $device = Access::device($request);
        if (! $user && ! $device) {
            return Inertia::render('Login', ['demo' => app()->environment('local') && config('queuepilot.demo')]);
        }
        $branches = $user ? Access::branches($request)->orderBy('id')->get() : DB::table('branches')->where('id', $device->branch_id)->get();

        return Inertia::render('Workspace', [
            'identity' => $user?->only('id', 'name', 'role') ?? ['id' => $device->id, 'name' => $device->name, 'role' => $device->kind],
            'branches' => $branches,
            'socket' => ['key' => config('broadcasting.connections.reverb.key'), 'enabled' => config('broadcasting.default') === 'reverb'],
        ]);
    }

    public function login(Request $request)
    {
        $credentials = $request->validate(['email' => 'required|email', 'password' => 'required|string']);
        if (! Auth::attempt($credentials)) {
            return back()->withErrors(['email' => 'Those credentials did not match.']);
        }
        $request->session()->regenerate();
        $request->session()->forget('queue_device');

        return redirect('/');
    }

    public function pair(Request $request)
    {
        $input = $request->validate(['code' => 'required|string|max:100']);
        $device = DB::table('devices')->where('token_hash', hash('sha256', trim($input['code'])))->whereNull('revoked_at')->first();
        if (! $device) {
            return back()->withErrors(['code' => 'This pairing code is invalid or revoked.']);
        }
        Auth::logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();
        $request->session()->put('queue_device', $device->id);
        Access::audit($device->branch_id, 'device_paired', device: $device->id);

        return redirect('/');
    }

    public function logout(Request $request)
    {
        Auth::logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return redirect('/');
    }

    public function socket(Request $request)
    {
        $channel = (string) $request->input('channel_name');
        abort_unless(preg_match('/^private-branch\.([1-9][0-9]*)$/D', $channel, $matches), 403);
        $branch = (int) $matches[1];
        if ($request->user()) {
            Access::branch($request, $branch);
        } else {
            abort_unless((int) Access::device($request)?->branch_id === $branch, 403);
        }
        $socket = (string) $request->input('socket_id');
        abort_unless(preg_match('/^[0-9]+\.[0-9]+$/D', $socket), 422);

        return response(Broadcast::connection('reverb')->getPusher()->authorizeChannel($channel, $socket), 200, ['Content-Type' => 'application/json']);
    }

    public function snapshot(Request $request, int $branch)
    {
        $device = $request->user() ? null : Access::device($request);
        if ($device) {
            abort_unless((int) $device->branch_id === $branch, 403);
            $location = DB::table('branches')->find($branch);
        } else {
            abort_unless($request->user(), 401);
            $location = Access::branch($request, $branch);
        }
        $start = now($location->timezone)->startOfDay();
        $calls = DB::table('public_calls')->where('branch_id', $branch)
            ->where('called_at', '>=', $start->copy()->utc())->orderByDesc('id')->limit(5)
            ->get(['id', 'number', 'counter']);
        $payload = ['calls' => $calls, 'server_time' => now()->toIso8601String()];
        if ($device?->kind === 'tv') {
            $playlist = TvCommercialController::displays($branch, (int) $device->id)->first();
            if (count($playlist['items'] ?? []) > 0) {
                $payload['playlist'] = $playlist;
            }

            return response()->json($payload)->header('Cache-Control', 'no-store');
        }
        $settings = DB::table('priority_settings')->find(1);
        $services = DB::table('services')->where('branch_id', $branch)->whereNull('archived_at')->orderBy('id')->get()->map(function ($service) use ($location, $settings) {
            $workflow = QueueEngine::workflow($service->id);
            $service->open = QueueEngine::open($workflow, $location);
            $service->senior_enabled = (bool) ($settings->enabled && $workflow?->senior_enabled);
            $service->preset = $workflow?->preset;
            $service->version = $workflow?->version;
            $service->kiosk_fields = KioskForm::fields($service->kiosk_fields);

            return $service;
        });
        $payload += ['services' => $services, 'priority' => $settings];
        if (! $device) {
            $counters = Access::counters($request, $branch)->orderBy('id')->get();
            $base = DB::table('tickets')->where('tickets.branch_id', $branch)
                ->join('services', 'services.id', '=', 'tickets.service_id')
                ->join('stages', 'stages.id', '=', 'tickets.stage_id');
            $columns = ['tickets.id', 'tickets.number', 'tickets.state', 'tickets.priority', 'tickets.verification', 'tickets.counter_id', 'tickets.service_id',
                'services.name as service', 'stages.name as stage', 'visit.queued_at', 'visit.called_at', 'visit.started_at'];
            $live = (clone $base)->join('ticket_visits as visit', fn ($join) => $join->on('visit.ticket_id', '=', 'tickets.id')->whereNull('visit.ended_at'));
            $waiting = (clone $live)->where('tickets.state', 'waiting');
            if ($request->user()->role === 'operator') {
                $waiting->whereIn('tickets.stage_id', DB::table('counter_stage')->whereIn('counter_id', $counters->pluck('id'))->select('stage_id'));
            }
            $payload += [
                'waiting' => (clone $waiting)->orderBy('visit.queued_at')->orderBy('visit.id')->limit(100)->get($columns),
                'waiting_total' => $waiting->count(),
                'active' => $live->whereIn('tickets.state', ['called', 'serving'])->whereIn('tickets.counter_id', $counters->pluck('id'))
                    ->select($columns)->selectRaw('tickets.kiosk_answers IS NOT NULL AS has_kiosk_answers')->get(),
                'counters' => $counters,
                'completed_today' => (clone $base)->where('tickets.state', 'completed')
                    ->where('tickets.finished_at', '>=', $start->copy()->utc())->where('tickets.finished_at', '<', $start->copy()->addDay()->utc())->count(),
                'serving_total' => (clone $base)->whereIn('tickets.state', ['called', 'serving'])->count(),
                'eligible_stages' => DB::table('counter_stage')->whereIn('counter_id', $counters->pluck('id'))->get(),
                'waiting_stages' => (clone $waiting)->orderBy('visit.queued_at')->orderBy('visit.id')->pluck('tickets.stage_id', 'tickets.id'),
                'activity' => DB::table('audit_events as audit')->leftJoin('tickets', 'tickets.id', '=', 'audit.ticket_id')
                    ->where('audit.branch_id', $branch)->orderByDesc('audit.id')->limit(8)->get(['audit.id','audit.action','audit.created_at','tickets.number']),
                'hourly' => $this->hourly($branch, $location->timezone),
                'tv_displays' => TvCommercialController::displays($branch),
            ];
        }

        return response()->json($payload)->header('Cache-Control', 'no-store');
    }

    private function hourly(int $branch, string $timezone): array
    {
        return DB::table('tickets')->where('branch_id', $branch)->where('business_date', now($timezone)->toDateString())
            ->selectRaw("EXTRACT(HOUR FROM created_at AT TIME ZONE ?) AS hour, COUNT(*) AS total", [$timezone])
            ->groupByRaw('1')->pluck('total', 'hour')->all();
    }

    public function issue(Request $request, int $branch)
    {
        $actor = $request->user()?->id;
        $device = $actor ? null : Access::device($request);
        if ($actor) {
            $location = Access::branch($request, $branch);
        } else {
            abort_unless($device?->kind === 'kiosk' && (int) $device->branch_id === $branch, 403);
            $location = DB::table('branches')->find($branch);
        }
        $input = $request->validate([
            'key' => 'required|uuid', 'service_id' => 'required|integer', 'priority' => 'required|in:regular,senior',
            'kiosk_revision' => 'sometimes|integer|min:0', 'answers' => 'sometimes|array|max:20', 'answers.*' => 'nullable|string|max:150',
        ]);
        $answers = $input['answers'] ?? [];
        unset($input['answers']);
        if ($answers !== []) {
            ksort($answers);
            $input['answer_digest'] = hash_hmac('sha256', json_encode($answers, JSON_THROW_ON_ERROR), config('app.key'));
        }
        $result = QueueEngine::command($location, $input['key'], $actor, $device?->id, 'issue', $input, fn () => QueueEngine::issue(
            $location, (int) $input['service_id'], $input['priority'], $actor, $device?->id, $answers, $input['kiosk_revision'] ?? null,
        ));

        return response()->json($result, 201);
    }

    public function ticketDetails(Request $request, int $branch, int $ticket)
    {
        Access::branch($request, $branch);
        $entry = DB::table('tickets')->where('branch_id', $branch)
            ->whereIn('counter_id', Access::counters($request, $branch)->select('id'))->whereIn('state', ['called', 'serving'])
            ->find($ticket) ?? abort(404);
        $answers = $entry->kiosk_answers ? json_decode(Crypt::decryptString($entry->kiosk_answers), true, flags: JSON_THROW_ON_ERROR) : [];
        Access::audit($branch, 'ticket_details_viewed', $request->user()->id, ticket: $entry->id, details: ['field_count' => count($answers)]);

        return response()->json(['answers' => $answers])->header('Cache-Control', 'no-store');
    }

    public function counter(Request $request, int $branch, int $counter)
    {
        $location = Access::branch($request, $branch);
        $allowed = fn () => Access::counters($request, $branch)->find($counter) ?? abort(403);
        $allowed();
        $input = $request->validate([
            'key' => 'required|uuid', 'action' => 'required|in:call,recall,start,complete,transfer,return,cancel,no_show,open,pause',
            'ticket_id' => ['required_unless:action,call,open,pause', 'integer'], 'service_id' => 'required_if:action,transfer|integer',
            'reason' => 'required_if:action,transfer,return,cancel,no_show,pause|nullable|string|max:500',
        ]);

        return response()->json(QueueEngine::command($location, $input['key'], $request->user()->id, null, 'counter', $input + ['counter' => $counter],
            fn () => QueueEngine::act($location, $allowed(), $request->user()->id, $input)));
    }

    public function waiting(Request $request, int $branch)
    {
        $location = Access::branch($request, $branch);
        $input = $request->validate([
            'key' => 'required|uuid', 'action' => 'required|in:priority,cancel', 'ticket_id' => 'required|integer',
            'counter_id' => [Rule::requiredIf($request->user()->role === 'operator'), 'nullable', 'integer'],
            'reason' => 'required|string|max:500', 'priority' => 'required_if:action,priority|in:regular,senior',
            'verification' => 'required_if:priority,senior|in:pending,verified,rejected',
        ]);
        $counter = isset($input['counter_id']) ? Access::counters($request, $branch)->find($input['counter_id']) ?? abort(403) : null;

        return response()->json(QueueEngine::command($location, $input['key'], $request->user()->id, null, 'waiting', $input,
            fn () => QueueEngine::waiting($location, $request->user()->id, $input, $counter)));
    }
}
