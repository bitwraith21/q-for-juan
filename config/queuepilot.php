<?php

return [
    'demo' => env('QUEUE_DEMO', false),
    'recovery' => env('RECOVERY_DRIVER', 'disabled'),
    'spool' => env('RECOVERY_SPOOL', '/recovery-control'),
    'overdue_hours' => (int) env('RECOVERY_OVERDUE_HOURS', 26),
    'alert_to' => env('RECOVERY_ALERT_TO'),
    'cloud_command' => env('RECOVERY_CLOUD_COMMAND'),
];
