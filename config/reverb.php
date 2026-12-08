<?php

$configuration = require base_path('vendor/laravel/reverb/config/reverb.php');
$configuration['apps']['apps'][0]['allowed_origins'] = array_filter(array_map('trim', explode(',', (string) env('REVERB_ALLOWED_ORIGINS', 'localhost,127.0.0.1'))));
$configuration['apps']['apps'][0]['accept_client_events_from'] = 'none';

return $configuration;
