<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Validator;

final class QueueAdmin extends Command
{
    protected $signature = 'queuepilot:admin {email} {--name=Headquarters Administrator}';

    protected $description = 'Create the initial headquarters administrator';

    public function handle(): int
    {
        $record = Validator::make([
            'email' => $this->argument('email'), 'name' => $this->option('name'), 'password' => $this->secret('Password (at least 12 characters)'),
        ], ['email' => 'required|email|unique:users,email', 'name' => 'required|string|max:100', 'password' => 'required|string|min:12|max:72'])->validate();
        $record['password'] = Hash::make($record['password']);
        DB::table('users')->insert($record + ['role' => 'hq_admin', 'created_at' => now(), 'updated_at' => now()]);
        $this->info('Headquarters administrator created.');

        return self::SUCCESS;
    }
}
