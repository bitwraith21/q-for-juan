<?php

namespace App\Http\Controllers;

use App\Support\Access;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class AuditController
{
    public function index(Request $request, int $branch)
    {
        Access::manage($request, $branch);
        $input = $request->validate(['search' => 'nullable|string|max:80', 'before' => 'nullable|integer|min:1', 'scope' => 'nullable|in:branch,organization']);
        $organization = ($input['scope'] ?? null) === 'organization';
        abort_if($organization && ! Access::headquarters($request), 403);
        $query = DB::table('audit_events as audit')->leftJoin('users as staff', 'staff.id', '=', 'audit.user_id')
            ->leftJoin('devices as device', 'device.id', '=', 'audit.device_id')
            ->leftJoin('branches as branch', 'branch.id', '=', 'audit.branch_id')
            ->when(! $organization, fn ($query) => $query->where('audit.branch_id', $branch))
            ->when(isset($input['before']), fn ($query) => $query->where('audit.id', '<', $input['before']))
            ->when(isset($input['search']), function ($query) use ($input) {
                $pattern = '%'.str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $input['search']).'%';
                $query->where(fn ($inner) => $inner->whereRaw("replace(audit.action, '_', ' ') ILIKE ?", [$pattern])
                    ->orWhere('staff.name', 'ilike', $pattern)->orWhere('device.name', 'ilike', $pattern)
                    ->orWhere('branch.name', 'ilike', $pattern));
            });
        $events = $query->orderByDesc('audit.id')->limit(51)->get([
            'audit.id', 'audit.action', 'audit.created_at', 'audit.reason', 'audit.details', 'audit.ticket_id', 'audit.device_id', 'audit.user_id',
            'staff.name as actor', 'device.name as device', 'branch.name as branch',
        ]);
        Access::audit($organization ? null : $branch, 'audit_log_viewed', $request->user()->id, details: ['scope' => $organization ? 'organization' : 'branch']);

        return response()->json([
            'events' => $events->take(50)->map(function ($event) {
                $event->details = $event->details ? json_decode($event->details, true) : [];

                return $event;
            })->values(),
            'next' => $events->count() > 50 ? $events[49]->id : null,
        ])->header('Cache-Control', 'no-store');
    }
}
