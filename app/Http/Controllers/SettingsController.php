<?php

namespace App\Http\Controllers;

use App\Events\QueueChanged;
use App\Support\Access;
use App\Support\KioskForm;
use App\Support\QueueEngine;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class SettingsController
{
    public function index(Request $request, int $branch)
    {
        Access::manage($request, $branch);
        Access::audit($branch, 'branch_settings_viewed', $request->user()->id);
        $services = DB::table('services')->where('branch_id', $branch)->get()->map(function ($service) {
            $workflow = QueueEngine::workflow($service->id);
            if ($workflow) {
                $workflow->hours = json_decode($workflow->hours, true);
                $workflow->stages = DB::table('stages')->where('workflow_id', $workflow->id)->orderBy('position')->get()->map(function ($stage) {
                    $stage->counters = DB::table('counter_stage')->where('stage_id', $stage->id)->pluck('counter_id');

                    return $stage;
                });
            }
            $service->workflow = $workflow;
            $service->kiosk_fields = KioskForm::fields($service->kiosk_fields);

            return $service;
        });

        return response()->json([
            'services' => $services,
            'counters' => DB::table('counters')->where('branch_id', $branch)->get(),
            'templates' => DB::table('service_templates')->orderBy('name')->get(),
            'devices' => DB::table('devices')->where('branch_id', $branch)->orderBy('id')
                ->select(['id', 'name', 'kind', 'revoked_at', 'commercial_enabled', 'playlist_loop', 'playlist_version'])
                ->selectRaw('pairing_code IS NOT NULL AS has_pairing_code')->get()->map(function ($device) {
                    $device->playlist = DB::table('commercial_device')->where('device_id', $device->id)->orderBy('position')->pluck('commercial_id');

                    return $device;
                }),
            'commercials' => DB::table('commercials')->where('branch_id', $branch)->whereNull('archived_at')
                ->orderBy('title')->orderBy('id')->get(['id', 'title', 'url', 'original_name']),
            'priority' => DB::table('priority_settings')->find(1),
            'organization_counters' => $request->user()->role === 'hq_admin' ? DB::table('counters')->get(['id', 'name', 'branch_id']) : [],
            'users' => Access::headquarters($request) ? DB::table('users')->orderBy('name')->get(['id', 'name', 'email', 'role'])->map(function ($user) {
                $user->branches = DB::table('branch_user')->where('user_id', $user->id)->pluck('branch_id');
                $user->counters = DB::table('counter_user')->where('user_id', $user->id)->pluck('counter_id');

                return $user;
            }) : [],
        ])->header('Cache-Control', 'no-store');
    }

    public function workflow(Request $request, int $branch, int $service)
    {
        Access::manage($request, $branch);
        abort_unless(DB::table('services')->where('branch_id', $branch)->where('id', $service)->exists(), 404);
        $input = $request->validate([
            'publish' => 'required|boolean', 'version' => 'required|integer|min:0',
            'preset' => 'required|in:single-single,multi-single,single-multi,multi-multi',
            'senior_enabled' => 'required|boolean',
            'hours' => 'required|array:1,2,3,4,5,6,7|size:7', 'hours.*' => 'present|array|max:6',
            'hours.*.*' => 'required|array|size:2',
            'hours.*.*.0' => ['required', 'date_format:H:i'],
            'hours.*.*.1' => ['required', 'regex:/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$/'],
            'stages' => 'required|array|min:1|max:12', 'stages.*.name' => 'required|string|max:100',
            'stages.*.senior_enabled' => 'required|boolean', 'stages.*.counters' => 'required|array|min:1|max:30',
            'stages.*.counters.*' => 'required|integer',
        ]);
        return DB::transaction(function () use ($request, $input, $branch, $service) {
            DB::table('branches')->lockForUpdate()->find($branch);
            $stages = $input['stages'];
            [$channels, $phases] = explode('-', $input['preset']);
            $hasSharedStage = collect($stages)->contains(fn ($stage) => count($stage['counters']) > 1);
            $this->require(($phases === 'multi') === (count($stages) > 1), 'stages', 'The stage count does not match the preset.');
            $this->require(($channels === 'multi') === $hasSharedStage, 'stages', 'The number of counters per stage does not match the preset.');
            $counters = DB::table('counters')->where('branch_id', $branch)->get()->keyBy('id');
            foreach ($stages as $index => $stage) {
                $ids = array_map('intval', $stage['counters']);
                $this->require(count(array_unique($ids)) === count($ids), 'stages', 'A stage may assign each counter once.');
                $this->require(collect($ids)->every(fn ($id) => $counters->has($id)), 'stages', 'Assign counters from this branch only.');
                $this->require(collect($ids)->contains(fn ($id) => ! $counters[$id]->senior_only), 'stages', 'Each stage needs a counter that can serve every ticket.');
                if (collect($ids)->contains(fn ($id) => $counters[$id]->senior_only)) {
                    $this->require($input['senior_enabled'] && $stage['senior_enabled'], 'stages', 'Enable priority before assigning a senior-only counter to stage '.($index + 1).'.');
                }
            }
            foreach ($input['hours'] as $periods) {
                $previous = '00:00';
                foreach ($periods as [$opens, $closes]) {
                    $this->require($opens >= $previous && $closes > $opens, 'hours', 'Enter non-overlapping opening periods in chronological order.');
                    $previous = $closes;
                }
            }
            $version = 1 + (int) QueueEngine::workflow($service)?->version;
            abort_unless($input['version'] === $version - 1, 409, 'A newer workflow was published. Reload the editor.');
            if ($input['publish']) {
                self::publish($service, $version, $input['preset'], $input['senior_enabled'], $input['hours'], $stages);
                Access::audit($branch, 'workflow_published', $request->user()->id, details: ['service_id' => $service, 'version' => $version]);
                QueueChanged::dispatch($branch);
            }

            return response()->json(['message' => $input['publish'] ? "Version $version published." : "Version $version is ready to publish.", 'version' => $version]);
        });
    }

    public static function publish(int $service, int $version, string $preset, bool $senior, array $hours, array $stages): int
    {
        $workflow = DB::table('workflows')->insertGetId([
            'service_id' => $service, 'version' => $version, 'preset' => $preset, 'senior_enabled' => $senior,
            'hours' => json_encode($hours, JSON_THROW_ON_ERROR), 'published_at' => now(),
        ]);
        foreach (array_values($stages) as $position => $stage) {
            $id = DB::table('stages')->insertGetId([
                'workflow_id' => $workflow, 'position' => $position + 1, 'name' => $stage['name'], 'senior_enabled' => $stage['senior_enabled'],
            ]);
            DB::table('counter_stage')->insert(array_map(fn ($counter) => ['counter_id' => $counter, 'stage_id' => $id], $stage['counters']));
        }

        return $workflow;
    }

    public function branchResource(Request $request, int $branch, string $resource)
    {
        Access::manage($request, $branch);
        $actor = $request->user()->id;
        return DB::transaction(function () use ($request, $branch, $resource, $actor) {
            DB::table('branches')->lockForUpdate()->find($branch);
            $code = null;
            if ($resource === 'services') {
                $input = $request->validate([
                    'name' => 'required|string|max:100', 'description' => 'nullable|string|max:200',
                    'prefix' => ['required', 'regex:/^[A-Z0-9]{1,8}$/', Rule::unique('services')->where('branch_id', $branch)],
                    'template_id' => 'nullable|integer|exists:service_templates,id',
                ]);
                $template = isset($input['template_id']) ? DB::table('service_templates')->find($input['template_id']) : null;
                $id = DB::table('services')->insertGetId(array_replace($input, ['branch_id' => $branch, 'description' => $input['description'] ?? $template?->description ?? '']));
            } elseif ($resource === 'counters') {
                $input = $request->validate([
                    'name' => ['required', 'string', 'max:80', Rule::unique('counters')->where('branch_id', $branch)],
                    'senior_only' => 'required|boolean',
                ]);
                $id = DB::table('counters')->insertGetId($input + ['branch_id' => $branch]);
            } elseif ($resource === 'devices') {
                $input = $request->validate(['name' => 'required|string|max:80', 'kind' => 'required|in:kiosk,tv']);
                $code = Str::random(40);
                $id = DB::table('devices')->insertGetId($input + [
                    'branch_id' => $branch, 'token_hash' => hash('sha256', $code), 'pairing_code' => Crypt::encryptString($code),
                ]);
            } else {
                abort(404);
            }
            Access::audit($branch, $resource.'_created', $actor, details: ['id' => $id]);
            QueueChanged::dispatch($branch);

            return response()->json(['id' => $id, 'code' => $code, 'message' => 'Created.'], 201)->header('Cache-Control', 'no-store');
        });
    }

    public function revoke(Request $request, int $branch, int $device)
    {
        Access::manage($request, $branch);
        DB::transaction(function () use ($request, $branch, $device) {
            DB::table('branches')->lockForUpdate()->find($branch);
            $updated = DB::table('devices')->where('branch_id', $branch)->where('id', $device)->whereNull('revoked_at')->update(['revoked_at' => now()]);
            abort_unless($updated, 404);
            Access::audit($branch, 'device_revoked', $request->user()->id, details: ['id' => $device]);
            QueueChanged::dispatch($branch);
        });

        return response()->json(['message' => 'Device revoked.']);
    }

    public function renameDevice(Request $request, int $branch, int $device)
    {
        Access::manage($request, $branch);
        $input = $request->validate(['name' => 'required|string|max:80']);
        DB::transaction(function () use ($request, $branch, $device, $input) {
            $query = DB::table('devices')->where('branch_id', $branch)->whereNull('revoked_at')->where('id', $device);
            $previous = (clone $query)->lockForUpdate()->first() ?? abort(404);
            $query->update(['name' => $input['name']]);
            Access::audit($branch, 'device_renamed', $request->user()->id, $device, details: ['before' => $previous->name, 'after' => $input['name']]);
        });
        rescue(fn () => QueueChanged::dispatch($branch));

        return response()->json(['message' => 'Device name saved.']);
    }

    public function pairingCode(Request $request, int $branch, int $device)
    {
        Access::manage($request, $branch);
        $input = $request->validate(['action' => 'required|in:reveal,rotate']);
        $code = DB::transaction(function () use ($request, $branch, $device, $input) {
            $query = DB::table('devices')->where('branch_id', $branch)->whereNull('revoked_at')->where('id', $device);
            $record = (clone $query)->lockForUpdate()->first() ?? abort(404);
            if ($input['action'] === 'reveal') {
                abort_unless($record->pairing_code, 409, 'This older device needs a new pairing code.');
                $code = Crypt::decryptString($record->pairing_code);
            } else {
                $code = Str::random(40);
                $query->update(['token_hash' => hash('sha256', $code), 'pairing_code' => Crypt::encryptString($code)]);
            }
            Access::audit($branch, $input['action'] === 'reveal' ? 'pairing_code_revealed' : 'pairing_code_rotated', $request->user()->id, $device);

            return $code;
        });

        return response()->json(['code' => $code])->header('Cache-Control', 'no-store');
    }

    public function organization(Request $request, string $resource)
    {
        abort_unless($request->user()->role === 'hq_admin', 403);
        $actor = $request->user()->id;
        return DB::transaction(function () use ($request, $resource, $actor) {
            $id = match ($resource) {
                'branches' => DB::table('branches')->insertGetId($request->validate([
                    'name' => 'required|string|max:100', 'code' => ['required', 'regex:/^[A-Z0-9-]{1,12}$/', 'unique:branches,code'],
                    'location' => 'required|string|max:100', 'timezone' => 'required|timezone',
                ])),
                'templates' => DB::table('service_templates')->insertGetId($request->validate([
                    'name' => 'required|string|max:100|unique:service_templates,name', 'description' => 'required|string|max:200',
                ])),
                'priority' => $this->savePriority($request),
                'users' => $this->saveUser($request),
                default => abort(404),
            };
            Access::audit(null, 'organization_'.$resource, $actor, details: ['id' => $id]);

            return response()->json(['id' => $id, 'message' => 'Saved.']);
        });
    }

    private function savePriority(Request $request): int
    {
        $input = $request->validate(['enabled' => 'required|boolean', 'verification_required' => 'required|boolean', 'eligibility' => 'required|string|max:220']);
        DB::table('priority_settings')->where('id', 1)->update($input);

        return 1;
    }

    private function saveUser(Request $request): int
    {
        $id = $request->integer('id') ?: null;
        $input = $request->validate([
            'id' => 'nullable|integer|exists:users,id',
            'name' => 'required|string|max:100', 'email' => ['required', 'email', Rule::unique('users')->ignore($id)],
            'password' => [$id ? 'nullable' : 'required', 'string', 'min:12', 'max:72'],
            'role' => 'required|in:hq_admin,hq_it,manager,operator',
            'branches' => 'present|array', 'branches.*' => 'integer|distinct|exists:branches,id',
            'counters' => 'present|array', 'counters.*' => 'integer|distinct|exists:counters,id',
        ]);
        abort_if($id === $request->user()->id && $input['role'] !== 'hq_admin', 422, 'Your own account must retain its administrator role.');
        $record = collect($input)->only(['name', 'email', 'role'])->all() + ['updated_at' => now()];
        if (! empty($input['password'])) {
            $record['password'] = Hash::make($input['password']);
        }
        $branches = $input['branches'];
        $counters = $input['counters'];
        $this->require(! in_array($input['role'], ['operator', 'manager'], true) || count($branches) > 0, 'branches', 'Assign at least one branch.');
        $this->require($input['role'] !== 'operator' || count($counters) > 0, 'counters', 'Assign at least one counter to an operator.');
        $matched = DB::table('counters')->whereIn('id', $counters)->whereIn('branch_id', $branches)->count();
        $this->require($matched === count($counters), 'counters', 'Assign counters only from the selected branches.');
        if ($id) {
            DB::table('users')->where('id', $id)->update($record);
        } else {
            $id = DB::table('users')->insertGetId($record + ['created_at' => now()]);
        }
        foreach (['branch' => $branches, 'counter' => $counters] as $type => $rows) {
            DB::table($type.'_user')->where('user_id', $id)->delete();
            if ($rows) {
                DB::table($type.'_user')->insert(array_map(fn ($value) => [$type.'_id' => $value, 'user_id' => $id], $rows));
            }
        }

        return $id;
    }

    private function require(bool $condition, string $field, string $message): void
    {
        if (! $condition) {
            throw ValidationException::withMessages([$field => $message]);
        }
    }
}
