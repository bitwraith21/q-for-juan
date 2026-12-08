<?php

namespace App\Http\Controllers;

use App\Events\QueueChanged;
use App\Support\Access;
use App\Support\KioskForm;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class IndustrySetupController
{
    public function index(Request $request, int $branch)
    {
        Access::manage($request, $branch);
        $presets = collect(config('industry_presets'))->map(fn ($preset, $key) => [
            'key' => $key, 'name' => $preset['name'], 'description' => $preset['description'], 'service_count' => count($preset['services']),
        ])->values();
        Access::audit($branch, 'industry_presets_viewed', $request->user()->id);

        return response()->json(['presets' => $presets])->header('Cache-Control', 'no-store');
    }

    public function preview(Request $request, int $branch, string $industry)
    {
        $location = Access::branch($request, $branch);
        Access::manage($request, $branch);
        $preset = $this->preset($industry);
        $plan = $this->plan($branch, $preset);
        Access::audit($branch, 'industry_preset_previewed', $request->user()->id, details: ['industry' => $industry]);

        return response()->json(['services' => $plan['services'], 'counters' => $plan['counters'], 'timezone' => $location->timezone])
            ->header('Cache-Control', 'no-store');
    }

    public function apply(Request $request, int $branch, string $industry)
    {
        Access::manage($request, $branch);
        $preset = $this->preset($industry);
        $input = $request->validate([
            'services' => 'required|array|list|min:1|max:'.count($preset['services']),
            'services.*' => 'required|string|distinct|max:8',
            'days' => 'required|array|list|min:1|max:7',
            'days.*' => 'required|integer|between:1,7|distinct',
            'opens' => 'required|date_format:H:i',
            'closes' => 'required|date_format:H:i|after:opens',
        ]);
        if (array_diff($input['services'], array_column($preset['services'], 'prefix'))) {
            throw ValidationException::withMessages(['services' => 'Choose services from this industry preset.']);
        }
        $hours = array_fill(1, 7, []);
        foreach ($input['days'] as $day) {
            $hours[$day] = [[$input['opens'], $input['closes']]];
        }
        $created = DB::transaction(function () use ($request, $branch, $industry, $preset, $input, $hours) {
            DB::table('branches')->lockForUpdate()->find($branch);
            $plan = $this->plan($branch, $preset);
            $selected = array_filter($plan['services'], fn ($service) => in_array($service['prefix'], $input['services'], true));
            foreach ($selected as $service) {
                abort_if($service['conflict'] !== null, 409, $service['name'].': '.$service['conflict'].' Review the preview and choose again.');
            }
            $usedCounters = [];
            $createdCounters = [];
            $services = [];
            foreach ($selected as $service) {
                $fields = KioskForm::normalize(array_map(fn ($field) => $field + ['key' => Str::uuid()->toString()], $service['fields']));
                $id = DB::table('services')->insertGetId([
                    'branch_id' => $branch, 'name' => $service['name'], 'prefix' => $service['prefix'], 'description' => $service['description'],
                    'kiosk_fields' => json_encode($fields, JSON_THROW_ON_ERROR), 'kiosk_revision' => $fields === [] ? 0 : 1,
                ]);
                $stages = [];
                foreach ($service['stages'] as $stage) {
                    $counters = [];
                    foreach ($stage['counters'] as $name) {
                        if (! isset($usedCounters[$name])) {
                            $usedCounters[$name] = $plan['counters'][$name]['id'] ?? DB::table('counters')->insertGetId(['branch_id' => $branch, 'name' => $name]);
                            if ($plan['counters'][$name]['id'] === null) {
                                $createdCounters[$name] = $usedCounters[$name];
                            }
                        }
                        $counters[] = $usedCounters[$name];
                    }
                    $stages[] = ['name' => $stage['name'], 'counters' => $counters, 'senior_enabled' => true];
                }
                SettingsController::publish($id, 1, $service['workflow'], true, $hours, $stages);
                $services[] = ['id' => $id, 'name' => $service['name'], 'prefix' => $service['prefix'], 'workflow' => $service['workflow']];
            }
            Access::audit($branch, 'industry_preset_applied', $request->user()->id, details: [
                'industry' => $industry, 'services' => $services, 'counters_created' => $createdCounters,
                'counters_reused' => array_diff_key($usedCounters, $createdCounters), 'hours' => $hours,
            ]);

            return ['services' => $services, 'counters_created' => count($createdCounters)];
        });
        rescue(fn () => QueueChanged::dispatch($branch));

        return response()->json($created, 201);
    }

    private function preset(string $industry): array
    {
        return config('industry_presets')[$industry] ?? abort(404, 'Unknown industry preset.');
    }

    private function plan(int $branch, array $preset): array
    {
        $services = DB::table('services')->where('branch_id', $branch)->get(['name', 'prefix']);
        $byName = $services->keyBy(fn ($service) => mb_strtolower($service->name));
        $byPrefix = $services->keyBy('prefix');
        $existingCounters = DB::table('counters')->where('branch_id', $branch)->orderByDesc('id')->get(['id', 'name', 'senior_only'])
            ->keyBy(fn ($counter) => mb_strtolower($counter->name));
        $counters = [];
        $planned = [];
        foreach ($preset['services'] as $service) {
            $conflict = match (true) {
                $byName->has(mb_strtolower($service['name'])) => 'A service with this name already exists.',
                $byPrefix->has($service['prefix']) => 'Ticket prefix '.$service['prefix'].' is already in use.',
                default => null,
            };
            $stages = [];
            foreach ($service['stages'] as $stage => $names) {
                foreach ($names as $name) {
                    $existing = $existingCounters->get(mb_strtolower($name));
                    $counters[$name] = ['id' => $existing?->id, 'status' => $existing?->senior_only ? 'restricted' : ($existing ? 'reuse' : 'create')];
                    if ($existing?->senior_only) {
                        $conflict ??= $name.' is reserved for Senior Priority.';
                    }
                }
                $stages[] = ['name' => $stage, 'counters' => $names];
            }
            $channels = collect($stages)->contains(fn ($stage) => count($stage['counters']) > 1) ? 'multi' : 'single';
            $phases = count($stages) > 1 ? 'multi' : 'single';
            $planned[] = array_replace($service, ['stages' => $stages, 'workflow' => "$channels-$phases", 'conflict' => $conflict]);
        }

        return ['services' => $planned, 'counters' => $counters];
    }
}
