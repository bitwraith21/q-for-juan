<?php

namespace Database\Seeders;

use App\Http\Controllers\SettingsController;
use App\Support\Access;
use App\Support\QueueEngine;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Hash;

final class PilotSeeder extends Seeder
{
    public function run(): void
    {
        if (! app()->environment(['local', 'testing']) || ! config('queuepilot.demo')) {
            throw new \RuntimeException('Pilot data requires a local or testing environment with QUEUE_DEMO=true.');
        }
        DB::transaction(function () {
            if (DB::table('branches')->exists()) {
                return;
            }
            $manila = DB::table('branches')->insertGetId(['code' => 'MNL', 'name' => 'Manila Central', 'location' => 'Metro Manila']);
            $cebu = DB::table('branches')->insertGetId(['code' => 'CEB', 'name' => 'Cebu South', 'location' => 'Central Visayas']);
            $admin = $this->user('Alex Reyes', 'admin@qforjuan.test', 'hq_admin');
            $this->user('Jordan Cruz', 'it@qforjuan.test', 'hq_it');
            $manager = $this->user('Sam Flores', 'manager@qforjuan.test', 'manager');
            $operator = $this->user('Jamie Santos', 'operator@qforjuan.test', 'operator');
            DB::table('branch_user')->insert([['branch_id' => $manila, 'user_id' => $manager], ['branch_id' => $manila, 'user_id' => $operator]]);
            $m = $this->counters($manila, ['Counter 1', 'Counter 2', 'Counter 3', 'Senior Desk']);
            $c = $this->counters($cebu, ['Counter 1', 'Counter 2', 'Counter 3']);
            DB::table('counter_user')->insert([['counter_id' => $m[0], 'user_id' => $operator], ['counter_id' => $m[1], 'user_id' => $operator]]);
            $this->service($manila, 'Customer Assistance', 'A', 'General inquiries and account support', 'multi-single', ['Assistance' => [$m[0], $m[1], $m[3]]]);
            $this->service($manila, 'Payments', 'P', 'Pay bills and request payment records', 'single-single', ['Cashier' => [$m[2]]]);
            $assistance = $this->service($manila, 'Applications', 'B', 'Submit and verify applications', 'multi-multi', ['Intake' => [$m[0], $m[1]], 'Processing' => [$m[2]]]);
            $this->service($cebu, 'Document Requests', 'D', 'Submit and release documents', 'single-multi', ['Verification' => [$c[0]], 'Release' => [$c[1]]]);
            $this->service($cebu, 'Customer Assistance', 'A', 'General inquiries and account support', 'multi-single', ['Assistance' => [$c[0], $c[2]]]);
            foreach ([$manila => 'MNL', $cebu => 'CEB'] as $branch => $prefix) {
                foreach (['kiosk', 'tv'] as $kind) {
                    DB::table('devices')->insert([
                        'branch_id' => $branch, 'kind' => $kind, 'name' => ucfirst($kind).' display',
                        'token_hash' => hash('sha256', 'pilot-'.$prefix.'-'.$kind),
                        'pairing_code' => Crypt::encryptString('pilot-'.$prefix.'-'.$kind),
                    ]);
                }
            }
            if (app()->environment('local')) {
                $this->activity($manila, $admin, $m, $assistance);
            }
        });
    }

    private function activity(int $manila, int $admin, array $counters, int $assistance): void
    {
        $location = DB::table('branches')->find($manila);
        $services = DB::table('services')->where('branch_id', $manila)->pluck('id', 'prefix');
        foreach (['A' => 26, 'P' => 9, 'B' => 12] as $prefix => $count) {
            for ($index = 0; $index < $count; $index++) {
                $id = QueueEngine::issue($location, $services[$prefix], $index % 7 === 0 ? 'senior' : 'regular', $admin, null)['ticket']['id'];
                $issued = now()->subMinutes(($count - $index) * 3 + ($index % 7) * 9);
                if ($issued->copy()->timezone($location->timezone)->toDateString() !== now($location->timezone)->toDateString()) {
                    $issued = now($location->timezone)->startOfDay()->utc();
                }
                DB::table('tickets')->where('id', $id)->update(['created_at' => $issued]);
                DB::table('ticket_visits')->where('ticket_id', $id)->update(['queued_at' => $issued]);
                if ($index < $count - 3) {
                    $end = $issued->copy()->addMinutes(5)->min(now());
                    DB::table('tickets')->where('id', $id)->update(['state' => 'completed', 'finished_at' => $end]);
                    DB::table('ticket_visits')->where('ticket_id', $id)->update([
                        'called_at' => $issued->copy()->addMinutes(2)->min($end), 'started_at' => $issued->copy()->addMinutes(3)->min($end),
                        'ended_at' => $end, 'outcome' => 'completed',
                    ]);
                }
            }
        }
        QueueEngine::call($location, DB::table('counters')->find($counters[0]), $admin);
        QueueEngine::call($location, DB::table('counters')->find($counters[2]), $admin);
        Access::audit($manila, 'workflow_published', $admin, details: ['service_id' => $assistance, 'version' => 1]);
    }

    private function user(string $name, string $email, string $role): int
    {
        return DB::table('users')->insertGetId([
            'name' => $name, 'email' => $email, 'role' => $role, 'password' => Hash::make('QforJuan-Pilot-2026'),
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function counters(int $branch, array $names): array
    {
        return array_map(fn ($name) => DB::table('counters')->insertGetId(['branch_id' => $branch, 'name' => $name, 'senior_only' => $name === 'Senior Desk']), $names);
    }

    private function service(int $branch, string $name, string $prefix, string $description, string $preset, array $stages): int
    {
        $template = DB::table('service_templates')->where('name', $name)->value('id')
            ?? DB::table('service_templates')->insertGetId(compact('name', 'description'));
        $service = DB::table('services')->insertGetId(compact('name', 'prefix', 'description') + ['branch_id' => $branch, 'template_id' => $template]);
        $rows = [];
        foreach ($stages as $title => $counters) {
            $rows[] = ['name' => $title, 'counters' => $counters, 'senior_enabled' => true];
        }
        SettingsController::publish($service, 1, $preset, true, array_fill(1, 7, [['00:00', '24:00']]), $rows);

        return $service;
    }
}
