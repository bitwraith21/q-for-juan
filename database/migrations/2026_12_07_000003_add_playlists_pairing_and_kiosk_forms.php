<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('devices', function (Blueprint $table) {
            $table->text('pairing_code')->nullable();
            $table->boolean('playlist_loop')->default(true);
            $table->unsignedInteger('playlist_version')->default(0);
        });
        Schema::create('commercials', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_id')->constrained();
            $table->string('title');
            $table->string('url', 2048)->nullable();
            $table->string('file')->nullable();
            $table->string('original_name')->nullable();
            $table->timestampTz('archived_at')->nullable();
            $table->timestampsTz();
            $table->index(['branch_id', 'archived_at']);
        });
        Schema::create('commercial_device', function (Blueprint $table) {
            $table->foreignId('device_id')->constrained()->cascadeOnDelete();
            $table->foreignId('commercial_id')->constrained();
            $table->unsignedInteger('position');
            $table->primary(['device_id', 'commercial_id']);
            $table->unique(['device_id', 'position']);
        });
        DB::table('devices')->where('kind', 'tv')->where(fn ($query) => $query->whereNotNull('commercial_file')->orWhereNotNull('commercial_url'))
            ->orderBy('id')->eachById(function ($device) {
                $id = DB::table('commercials')->insertGetId([
                    'branch_id' => $device->branch_id, 'title' => $device->commercial_name ?? $device->name.' commercial',
                    'url' => $device->commercial_url, 'file' => $device->commercial_file, 'original_name' => $device->commercial_name,
                    'created_at' => now(), 'updated_at' => now(),
                ]);
                DB::table('commercial_device')->insert(['device_id' => $device->id, 'commercial_id' => $id, 'position' => 0]);
            });
        if (app()->environment(['local', 'testing']) && config('queuepilot.demo')) {
            foreach (['MNL', 'CEB'] as $branch) {
                foreach (['tv', 'kiosk'] as $kind) {
                    $code = "pilot-$branch-$kind";
                    DB::table('devices')->where('token_hash', hash('sha256', $code))
                        ->update(['pairing_code' => Crypt::encryptString($code)]);
                }
            }
        }
        Schema::table('services', function (Blueprint $table) {
            $table->json('kiosk_fields')->nullable();
            $table->unsignedInteger('kiosk_revision')->default(0);
            $table->timestampTz('archived_at')->nullable();
        });
        Schema::table('tickets', fn (Blueprint $table) => $table->text('kiosk_answers')->nullable());
    }

    public function down(): void
    {
        Schema::table('tickets', fn (Blueprint $table) => $table->dropColumn('kiosk_answers'));
        Schema::table('services', fn (Blueprint $table) => $table->dropColumn(['kiosk_fields', 'kiosk_revision', 'archived_at']));
        Schema::dropIfExists('commercial_device');
        Schema::dropIfExists('commercials');
        Schema::table('devices', fn (Blueprint $table) => $table->dropColumn(['pairing_code', 'playlist_loop', 'playlist_version']));
    }
};
