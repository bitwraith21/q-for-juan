<?php

namespace App\Support;

use Illuminate\Database\Query\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class Access
{
    public static function headquarters(Request $request): bool
    {
        return in_array($request->user()?->role, ['hq_admin', 'hq_it'], true);
    }

    public static function branches(Request $request): Builder
    {
        return DB::table('branches')->when(! self::headquarters($request), function (Builder $query) use ($request) {
            $query->whereIn('id', DB::table('branch_user')->where('user_id', $request->user()?->id)->select('branch_id'));
        });
    }

    public static function branch(Request $request, int $id): object
    {
        return self::branches($request)->find($id) ?? abort(403, 'You do not have access to this branch.');
    }

    public static function manage(Request $request, int $id): void
    {
        self::branch($request, $id);
        abort_unless(self::headquarters($request) || $request->user()->role === 'manager', 403);
    }

    public static function counters(Request $request, int $branch): Builder
    {
        return DB::table('counters')->where('branch_id', $branch)
            ->when($request->user()?->role === 'operator', fn (Builder $query) => $query->whereIn(
                'id', DB::table('counter_user')->where('user_id', $request->user()->id)->select('counter_id')
            ));
    }

    public static function device(Request $request): ?object
    {
        $id = $request->session()->get('queue_device');
        return $id ? DB::table('devices')->whereNull('revoked_at')->find($id) : null;
    }

    public static function audit(int|null $branch, string $action, ?int $actor = null, ?int $device = null, ?int $ticket = null, ?string $reason = null, array $details = []): void
    {
        DB::table('audit_events')->insert([
            'branch_id' => $branch,
            'user_id' => $actor,
            'device_id' => $device,
            'ticket_id' => $ticket,
            'action' => $action,
            'reason' => $reason,
            'details' => json_encode($details, JSON_THROW_ON_ERROR),
            'created_at' => now(),
        ]);
    }
}
