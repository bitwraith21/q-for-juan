<?php

use App\Http\Controllers\AuditController;
use App\Http\Controllers\IndustrySetupController;
use App\Http\Controllers\KioskSettingsController;
use App\Http\Controllers\OperationsController;
use App\Http\Controllers\RecoveryController;
use App\Http\Controllers\ReportController;
use App\Http\Controllers\SettingsController;
use App\Http\Controllers\TvCommercialController;
use Illuminate\Support\Facades\Route;

foreach (['branch', 'counter', 'service', 'device', 'commercial', 'ticket'] as $parameter) {
    Route::pattern($parameter, '[1-9][0-9]*');
}

Route::get('/', [OperationsController::class, 'home'])->name('login');
Route::post('/login', [OperationsController::class, 'login'])->middleware('throttle:10,1');
Route::post('/pair', [OperationsController::class, 'pair'])->middleware('throttle:10,1');
Route::post('/logout', [OperationsController::class, 'logout']);
Route::post('/broadcasting/auth', [OperationsController::class, 'socket']);
Route::get('/queue/{branch}', [OperationsController::class, 'snapshot']);
Route::get('/queue/{branch}/tv/{device}/commercial/{commercial}/{file}', [TvCommercialController::class, 'show'])
    ->where('file', '[0-9a-f-]{36}\.(?:mp4|webm)')->name('tv.commercial');
Route::post('/queue/{branch}/issue', [OperationsController::class, 'issue']);
Route::middleware('auth')->group(function () {
    Route::post('/queue/{branch}/counters/{counter}', [OperationsController::class, 'counter']);
    Route::post('/queue/{branch}/waiting', [OperationsController::class, 'waiting']);
    Route::get('/queue/{branch}/tickets/{ticket}/details', [OperationsController::class, 'ticketDetails']);
    Route::get('/reports', ReportController::class);
    Route::get('/settings/{branch}', [SettingsController::class, 'index']);
    Route::get('/settings/{branch}/industry-presets', [IndustrySetupController::class, 'index']);
    Route::get('/settings/{branch}/industry-presets/{industry}', [IndustrySetupController::class, 'preview'])->where('industry', '[a-z]+');
    Route::post('/settings/{branch}/industry-presets/{industry}', [IndustrySetupController::class, 'apply'])->where('industry', '[a-z]+');
    Route::post('/settings/{branch}/workflow/{service}', [SettingsController::class, 'workflow']);
    Route::post('/settings/{branch}/services/{service}', [KioskSettingsController::class, 'save']);
    Route::post('/settings/{branch}/services/{service}/archive', [KioskSettingsController::class, 'archive']);
    Route::get('/settings/{branch}/kiosk-preview', [KioskSettingsController::class, 'preview']);
    Route::get('/settings/{branch}/audit', [AuditController::class, 'index']);
    Route::post('/settings/{branch}/devices/{device}/revoke', [SettingsController::class, 'revoke']);
    Route::post('/settings/{branch}/devices/{device}/name', [SettingsController::class, 'renameDevice']);
    Route::post('/settings/{branch}/devices/{device}/pairing-code', [SettingsController::class, 'pairingCode']);
    Route::post('/settings/{branch}/devices/{device}/playlist', [TvCommercialController::class, 'playlist']);
    Route::post('/settings/{branch}/commercials', [TvCommercialController::class, 'save']);
    Route::post('/settings/{branch}/commercials/{commercial}', [TvCommercialController::class, 'save']);
    Route::post('/settings/{branch}/commercials/{commercial}/delete', [TvCommercialController::class, 'remove']);
    Route::post('/settings/{branch}/{resource}', [SettingsController::class, 'branchResource']);
    Route::post('/organization/{resource}', [SettingsController::class, 'organization']);
    Route::get('/recovery', [RecoveryController::class, 'index']);
    Route::post('/recovery', [RecoveryController::class, 'store']);
});
