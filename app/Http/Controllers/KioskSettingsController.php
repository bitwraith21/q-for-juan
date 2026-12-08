<?php

namespace App\Http\Controllers;

use App\Events\QueueChanged;
use App\Support\Access;
use App\Support\KioskForm;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

final class KioskSettingsController
{
    public function save(Request $request, int $branch, int $service)
    {
        Access::manage($request, $branch);
        $input = $request->validate([
            'name' => 'required|string|max:100', 'description' => 'nullable|string|max:200', 'revision' => 'required|integer|min:0',
            'prefix' => ['required', 'regex:/^[A-Z0-9]{1,8}$/', Rule::unique('services')->where('branch_id', $branch)->ignore($service)],
        ] + KioskForm::rules());
        $fields = KioskForm::normalize($input['fields']);
        DB::transaction(function () use ($request, $branch, $service, $input, $fields) {
            DB::table('branches')->lockForUpdate()->find($branch);
            $previous = DB::table('services')->where('branch_id', $branch)->find($service) ?? abort(404);
            abort_unless((int) $input['revision'] === (int) $previous->kiosk_revision, 409, 'This service changed. Reopen the editor before saving.');
            abort_if($previous->prefix !== $input['prefix'] && DB::table('tickets')->where('issued_service_id', $service)->exists(), 422, 'The ticket prefix is fixed once the service has issued tickets.');
            $before = [
                'name' => $previous->name, 'description' => $previous->description, 'prefix' => $previous->prefix, 'fields' => KioskForm::fields($previous->kiosk_fields),
            ];
            $after = [
                'name' => $input['name'], 'description' => $input['description'] ?? '', 'prefix' => $input['prefix'], 'fields' => $fields,
            ];
            DB::table('services')->where('id', $service)->update([
                'name' => $after['name'], 'description' => $after['description'], 'prefix' => $after['prefix'],
                'kiosk_fields' => json_encode($fields, JSON_THROW_ON_ERROR), 'kiosk_revision' => $previous->kiosk_revision + 1,
            ]);
            Access::audit($branch, 'service_kiosk_form_updated', $request->user()->id, details: ['service_id' => $service, 'before' => $before, 'after' => $after]);
        });
        rescue(fn () => QueueChanged::dispatch($branch));

        return response()->json(['message' => 'Service and kiosk form saved.']);
    }

    public function archive(Request $request, int $branch, int $service)
    {
        Access::manage($request, $branch);
        $input = $request->validate(['archived' => 'required|boolean']);
        DB::transaction(function () use ($request, $branch, $service, $input) {
            DB::table('branches')->lockForUpdate()->find($branch);
            $item = DB::table('services')->where('branch_id', $branch)->find($service) ?? abort(404);
            DB::table('services')->where('id', $service)->update(['archived_at' => $input['archived'] ? now() : null]);
            Access::audit($branch, $input['archived'] ? 'service_archived' : 'service_restored', $request->user()->id, details: [
                'service_id' => $service, 'name' => $item->name,
            ]);
        });
        rescue(fn () => QueueChanged::dispatch($branch));

        return response()->json(['message' => $input['archived'] ? 'Service archived.' : 'Service restored.']);
    }

    public function preview(Request $request, int $branch)
    {
        Access::manage($request, $branch);
        Access::audit($branch, 'kiosk_preview_opened', $request->user()->id);

        return response()->json(['ok' => true])->header('Cache-Control', 'no-store');
    }
}
