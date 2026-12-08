<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('branches', function (Blueprint $table) {
            $table->id();
            $table->string('code', 12)->unique();
            $table->string('name');
            $table->string('location')->default('');
            $table->string('timezone')->default('Asia/Manila');
        });
        Schema::table('users', fn (Blueprint $table) => $table->string('role')->default('operator'));
        Schema::create('branch_user', function (Blueprint $table) {
            $table->foreignId('branch_id')->constrained();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->primary(['branch_id', 'user_id']);
        });
        Schema::create('counters', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_id')->constrained();
            $table->string('name');
            $table->boolean('senior_only')->default(false);
            $table->boolean('is_open')->default(true);
            $table->unique(['branch_id', 'name']);
        });
        Schema::create('counter_user', function (Blueprint $table) {
            $table->foreignId('counter_id')->constrained();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->primary(['counter_id', 'user_id']);
        });
        Schema::create('service_templates', function (Blueprint $table) {
            $table->id();
            $table->string('name')->unique();
            $table->string('description');
        });
        Schema::create('services', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_id')->constrained();
            $table->foreignId('template_id')->nullable()->constrained('service_templates');
            $table->string('name');
            $table->string('prefix', 8);
            $table->string('description')->default('');
            $table->unique(['branch_id', 'prefix']);
        });
        Schema::create('workflows', function (Blueprint $table) {
            $table->id();
            $table->foreignId('service_id')->constrained();
            $table->unsignedInteger('version');
            $table->string('preset');
            $table->boolean('senior_enabled');
            $table->json('hours');
            $table->timestampTz('published_at');
            $table->unique(['service_id', 'version']);
        });
        Schema::create('stages', function (Blueprint $table) {
            $table->id();
            $table->foreignId('workflow_id')->constrained();
            $table->unsignedSmallInteger('position');
            $table->string('name');
            $table->boolean('senior_enabled');
            $table->unique(['workflow_id', 'position']);
        });
        Schema::create('counter_stage', function (Blueprint $table) {
            $table->foreignId('counter_id')->constrained();
            $table->foreignId('stage_id')->constrained();
            $table->primary(['counter_id', 'stage_id']);
        });
        Schema::create('priority_settings', function (Blueprint $table) {
            $table->id();
            $table->boolean('enabled')->default(true);
            $table->string('eligibility')->default('Customers aged 60 and over.');
            $table->boolean('verification_required')->default(false);
        });
        DB::table('priority_settings')->insert(['id' => 1]);
        Schema::create('devices', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_id')->constrained();
            $table->string('name');
            $table->string('kind');
            $table->string('token_hash', 64)->unique();
            $table->timestampTz('revoked_at')->nullable();
        });
        Schema::create('ticket_sequences', function (Blueprint $table) {
            $table->foreignId('service_id')->constrained();
            $table->date('business_date');
            $table->unsignedInteger('last_number');
            $table->primary(['service_id', 'business_date']);
        });
        Schema::create('tickets', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_id')->constrained();
            $table->foreignId('issued_service_id')->constrained('services');
            $table->foreignId('service_id')->constrained();
            $table->foreignId('workflow_id')->constrained();
            $table->foreignId('stage_id')->constrained();
            $table->foreignId('counter_id')->nullable()->constrained();
            $table->date('business_date');
            $table->string('number', 24);
            $table->string('state');
            $table->string('priority');
            $table->string('verification');
            $table->timestampTz('created_at');
            $table->timestampTz('finished_at')->nullable();
            $table->unique(['branch_id', 'business_date', 'number']);
            $table->index(['branch_id', 'state', 'stage_id']);
            $table->index(['branch_id', 'business_date', 'service_id', 'priority']);
        });
        DB::statement("CREATE UNIQUE INDEX tickets_one_active_per_counter ON tickets (counter_id) WHERE state IN ('called', 'serving')");
        Schema::create('ticket_visits', function (Blueprint $table) {
            $table->id();
            $table->foreignId('ticket_id')->constrained();
            $table->foreignId('service_id')->constrained();
            $table->foreignId('stage_id')->constrained();
            $table->foreignId('counter_id')->nullable()->constrained();
            $table->timestampTz('queued_at');
            $table->timestampTz('called_at')->nullable();
            $table->timestampTz('started_at')->nullable();
            $table->timestampTz('ended_at')->nullable();
            $table->string('outcome')->nullable();
            $table->index(['ticket_id', 'ended_at']);
        });
        DB::statement('CREATE UNIQUE INDEX tickets_one_open_visit ON ticket_visits (ticket_id) WHERE ended_at IS NULL');
        Schema::create('queue_commands', function (Blueprint $table) {
            $table->foreignId('branch_id')->constrained();
            $table->uuid('key');
            $table->string('fingerprint', 64);
            $table->json('response');
            $table->primary(['branch_id', 'key']);
        });
        Schema::create('audit_events', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_id')->nullable()->constrained();
            $table->foreignId('ticket_id')->nullable()->constrained();
            $table->foreignId('user_id')->nullable()->constrained();
            $table->foreignId('device_id')->nullable()->constrained();
            $table->string('action');
            $table->string('reason', 500)->nullable();
            $table->json('details')->nullable();
            $table->timestampTz('created_at');
            $table->index(['branch_id', 'id']);
        });
        Schema::create('public_calls', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_id')->constrained();
            $table->string('number', 24);
            $table->string('counter');
            $table->timestampTz('called_at');
            $table->index(['branch_id', 'id']);
        });
        Schema::create('recovery_runs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->nullable()->constrained();
            $table->string('kind');
            $table->string('state')->default('pending')->index();
            $table->string('backup_label')->nullable();
            $table->timestampTz('target_at')->nullable();
            $table->timestampTz('recoverable_at')->nullable();
            $table->text('result')->nullable();
            $table->timestampTz('started_at')->nullable();
            $table->timestampTz('finished_at')->nullable();
            $table->timestampsTz();
        });
    }

    public function down(): void
    {
        foreach (['recovery_runs', 'public_calls', 'audit_events', 'queue_commands', 'ticket_visits', 'tickets', 'ticket_sequences', 'devices', 'priority_settings', 'counter_stage', 'stages', 'workflows', 'services', 'service_templates', 'counter_user', 'counters', 'branch_user'] as $table) {
            Schema::dropIfExists($table);
        }
        Schema::table('users', fn (Blueprint $table) => $table->dropColumn('role'));
        Schema::dropIfExists('branches');
    }
};
