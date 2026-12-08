<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('devices', function (Blueprint $table) {
            $table->boolean('commercial_enabled')->default(false);
            $table->string('commercial_url', 2048)->nullable();
            $table->string('commercial_file')->nullable();
            $table->string('commercial_name')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('devices', function (Blueprint $table) {
            $table->dropColumn(['commercial_enabled', 'commercial_url', 'commercial_file', 'commercial_name']);
        });
    }
};
