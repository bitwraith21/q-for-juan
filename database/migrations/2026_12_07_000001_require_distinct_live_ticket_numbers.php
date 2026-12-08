<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::statement("CREATE UNIQUE INDEX tickets_one_live_number ON tickets (branch_id, number) WHERE state IN ('waiting', 'called', 'serving')");
    }

    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS tickets_one_live_number');
    }
};
