<?php

namespace App\Http\Controllers;

use App\Support\Access;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class ReportController
{
    public function __invoke(Request $request)
    {
        abort_unless(Access::headquarters($request) || $request->user()->role === 'manager', 403);
        $input = $request->validate([
            'branch' => 'nullable|integer', 'service' => 'nullable|integer',
            'from' => 'required|date_format:Y-m-d', 'to' => 'required|date_format:Y-m-d|after_or_equal:from',
            'priority' => 'nullable|in:regular,senior', 'format' => 'nullable|in:json,csv',
        ]);
        abort_if(CarbonImmutable::parse($input['from'])->diffInDays(CarbonImmutable::parse($input['to'])) > 366, 422, 'Choose a range of at most one year.');
        $branches = Access::branches($request);
        if (isset($input['branch'])) {
            $branches->where('id', Access::branch($request, $input['branch'])->id);
        }
        $reports = DB::table('ticket_visits as v')->join('tickets as t', 't.id', '=', 'v.ticket_id')
            ->join('branches as b', 'b.id', '=', 't.branch_id')->join('services as s', 's.id', '=', 'v.service_id')
            ->whereIn('b.id', $branches->select('id'))
            ->whereRaw('(v.queued_at AT TIME ZONE b.timezone)::date BETWEEN ? AND ?', [$input['from'], $input['to']])
            ->when(isset($input['service']), fn ($query) => $query->where('s.id', $input['service']))
            ->when(isset($input['priority']), fn ($query) => $query->where('t.priority', $input['priority']))
            ->selectRaw("b.name AS branch, s.name AS service, (v.queued_at AT TIME ZONE b.timezone)::date AS date, t.priority,
                COUNT(*) AS visits,
                COUNT(*) FILTER (WHERE v.outcome = 'completed') AS completed,
                COUNT(*) FILTER (WHERE v.outcome = 'no_show') AS no_shows,
                ROUND(AVG(EXTRACT(EPOCH FROM v.called_at - v.queued_at))) AS wait_seconds,
                ROUND(AVG(EXTRACT(EPOCH FROM v.ended_at - v.started_at))) AS service_seconds")
            ->groupByRaw('b.id, s.id, 3, t.priority')->orderByDesc('date')->orderBy('branch')->orderBy('service');
        $columns = ['branch', 'service', 'date', 'priority', 'visits', 'completed', 'no_shows', 'wait_seconds', 'service_seconds'];
        if (($input['format'] ?? 'json') === 'csv') {
            return response()->streamDownload(function () use ($reports, $columns) {
                $file = fopen('php://output', 'w');
                fputcsv($file, $columns, escape: '');
                foreach ($reports->cursor() as $row) {
                    $values = array_map(fn ($field) => $row->{$field}, $columns);
                    fputcsv($file, array_map(fn ($value) => is_string($value) && preg_match('/^[=+@\-\x00-\x20]/', $value) ? "'".$value : $value, $values), escape: '');
                }
                fclose($file);
            }, 'qforjuan-report.csv', ['Content-Type' => 'text/csv; charset=UTF-8', 'Cache-Control' => 'no-store']);
        }

        $services = DB::table('services')->whereIn('branch_id', Access::branches($request)->select('id'))
            ->orderBy('name')->get(['id', 'branch_id', 'name']);

        return response()->json(['rows' => $reports->limit(500)->get(), 'limit' => 500, 'services' => $services])->header('Cache-Control', 'no-store');
    }
}
