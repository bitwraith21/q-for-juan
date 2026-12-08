<?php

namespace App\Http\Controllers;

use App\Events\QueueChanged;
use App\Support\Access;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Throwable;

final class TvCommercialController
{
    public static function displays(int $branch, ?int $device = null): Collection
    {
        $displays = DB::table('devices')->where('branch_id', $branch)->where('kind', 'tv')->whereNull('revoked_at')
            ->when($device !== null, fn ($query) => $query->where('id', $device))->orderBy('id')
            ->get(['id', 'name', 'commercial_enabled', 'playlist_loop']);
        $items = DB::table('commercial_device as playlist')->join('commercials as video', 'video.id', '=', 'playlist.commercial_id')
            ->whereIn('playlist.device_id', $displays->pluck('id'))->where('video.branch_id', $branch)->whereNull('video.archived_at')
            ->orderBy('playlist.position')->get(['playlist.device_id', 'video.id', 'video.title', 'video.url', 'video.file'])->groupBy('device_id');

        return $displays->map(fn ($tv) => [
            'id' => $tv->id, 'name' => $tv->name, 'loop' => (bool) $tv->playlist_loop,
            'items' => $tv->commercial_enabled ? $items->get($tv->id, collect())->map(fn ($item) => [
                'id' => $item->id, 'title' => $item->title,
                'url' => $item->file ? route('tv.commercial', [
                    'branch' => $branch, 'device' => $tv->id, 'commercial' => $item->id, 'file' => $item->file,
                ], absolute: false) : $item->url,
            ])->values() : [],
        ]);
    }

    public function save(Request $request, int $branch, ?int $commercial = null)
    {
        Access::manage($request, $branch);
        if ($commercial !== null) {
            abort_unless($this->library($branch)->where('id', $commercial)->exists(), 404);
        }
        $input = $request->validate([
            'title' => 'required|string|max:150',
            'source' => $commercial === null ? 'required|in:upload,url' : 'required|in:keep,upload,url',
            'video' => 'exclude_unless:source,upload|required|file|max:102400|mimetypes:video/mp4,video/webm',
            'url' => 'exclude_unless:source,url|required|url:https|max:2048',
        ], ['url.url' => 'Enter a direct HTTPS video link.', 'video.mimetypes' => 'Choose an MP4 or WebM video.']);
        $source = $input['source'];
        $changes = ['title' => $input['title'], 'updated_at' => now()];
        $file = null;
        $disk = Storage::disk('commercials');
        if ($source === 'url') {
            $url = $input['url'];
            if (parse_url($url, PHP_URL_USER) !== null || parse_url($url, PHP_URL_PASS) !== null) {
                throw ValidationException::withMessages(['url' => 'Use a video link without embedded credentials.']);
            }
            $changes += ['file' => null, 'original_name' => null, 'url' => $url];
        }
        if ($source === 'upload') {
            $upload = $request->file('video');
            $extension = $upload->getMimeType() === 'video/webm' ? 'webm' : 'mp4';
            $file = Str::uuid()->toString().'.'.$extension;
            $disk->putFileAs('', $upload, $file);
            $changes += ['file' => $file, 'original_name' => Str::limit($upload->getClientOriginalName(), 180, ''), 'url' => null];
        }
        try {
            $id = DB::transaction(function () use ($request, $branch, $commercial, $source, $changes) {
                DB::table('branches')->lockForUpdate()->find($branch);
                if ($commercial === null) {
                    $id = DB::table('commercials')->insertGetId($changes + ['branch_id' => $branch, 'created_at' => now()]);
                    $before = null;
                } else {
                    $current = $this->library($branch)->find($commercial) ?? abort(404);
                    $this->library($branch)->where('id', $commercial)->update($changes);
                    $id = $commercial;
                    $before = ['title' => $current->title, 'source' => $current->file ? 'upload' : 'url'];
                }
                Access::audit($branch, $commercial === null ? 'commercial_created' : 'commercial_updated', $request->user()->id, details: [
                    'commercial_id' => $id, 'before' => $before, 'title' => $changes['title'], 'source' => $source,
                ]);

                return $id;
            });
        } catch (Throwable $error) {
            if ($file) {
                $disk->delete($file);
            }
            throw $error;
        }
        rescue(fn () => QueueChanged::dispatch($branch));

        return response()->json(['id' => $id, 'message' => 'Commercial saved.'], $commercial === null ? 201 : 200);
    }

    public function remove(Request $request, int $branch, int $commercial)
    {
        Access::manage($request, $branch);
        DB::transaction(function () use ($request, $branch, $commercial) {
            DB::table('branches')->lockForUpdate()->find($branch);
            $video = $this->library($branch)->find($commercial) ?? abort(404);
            $playlist = DB::table('commercial_device')->where('commercial_id', $commercial);
            $devices = $playlist->pluck('device_id');
            $playlist->delete();
            DB::table('devices')->whereIn('id', $devices)->increment('playlist_version');
            $this->library($branch)->where('id', $commercial)->update(['archived_at' => now(), 'updated_at' => now()]);
            Access::audit($branch, 'commercial_deleted', $request->user()->id, details: [
                'commercial_id' => $commercial, 'title' => $video->title, 'affected_devices' => $devices->all(),
            ]);
        });
        rescue(fn () => QueueChanged::dispatch($branch));

        return response()->json(['message' => 'Commercial removed from the library and its playlists.']);
    }

    public function playlist(Request $request, int $branch, int $device)
    {
        Access::manage($request, $branch);
        $input = $request->validate([
            'enabled' => 'required|boolean', 'loop' => 'required|boolean', 'version' => 'required|integer|min:0',
            'items' => 'present|array|list', 'items.*' => 'required|integer|distinct',
        ]);
        DB::transaction(function () use ($request, $branch, $device, $input) {
            DB::table('branches')->lockForUpdate()->find($branch);
            $tv = DB::table('devices')->where('branch_id', $branch)->where('kind', 'tv')->whereNull('revoked_at')->find($device) ?? abort(404);
            abort_unless((int) $input['version'] === (int) $tv->playlist_version, 409, 'This playlist changed. Reopen the editor before saving.');
            $ids = array_map('intval', $input['items']);
            if ($this->library($branch)->whereIn('id', $ids)->count() !== count($ids)) {
                throw ValidationException::withMessages(['items' => 'Choose active commercials from this branch library.']);
            }
            $playlist = DB::table('commercial_device')->where('device_id', $device);
            $before = (clone $playlist)->orderBy('position')->pluck('commercial_id')->all();
            $playlist->delete();
            foreach (array_chunk($ids, 500, preserve_keys: true) as $chunk) {
                $rows = [];
                foreach ($chunk as $position => $id) {
                    $rows[] = ['device_id' => $device, 'commercial_id' => $id, 'position' => $position];
                }
                DB::table('commercial_device')->insert($rows);
            }
            DB::table('devices')->where('id', $device)->update([
                'commercial_enabled' => $input['enabled'], 'playlist_loop' => $input['loop'], 'playlist_version' => $tv->playlist_version + 1,
            ]);
            Access::audit($branch, 'tv_playlist_updated', $request->user()->id, $device, details: [
                'before' => ['enabled' => (bool) $tv->commercial_enabled, 'loop' => (bool) $tv->playlist_loop, 'items' => $before],
                'after' => ['enabled' => (bool) $input['enabled'], 'loop' => (bool) $input['loop'], 'items' => $ids],
            ]);
        });
        rescue(fn () => QueueChanged::dispatch($branch));

        return response()->json(['message' => 'TV playlist saved.']);
    }

    public function show(Request $request, int $branch, int $device, int $commercial, string $file)
    {
        if ($request->user()) {
            Access::branch($request, $branch);
        } else {
            $paired = Access::device($request);
            abort_unless($paired?->kind === 'tv' && (int) $paired->id === $device && (int) $paired->branch_id === $branch, 403);
        }
        $allowed = DB::table('devices')->where('id', $device)->where('branch_id', $branch)
            ->where('kind', 'tv')->whereNull('revoked_at')->where('commercial_enabled', true)
            ->whereIn('id', DB::table('commercial_device')->where('commercial_id', $commercial)->select('device_id'))->exists();
        abort_unless($allowed && $this->library($branch)->where('id', $commercial)->where('file', $file)->exists(), 404);
        $disk = Storage::disk('commercials');
        abort_unless($disk->exists($file), 404);

        return response()->file($disk->path($file), [
            'Cache-Control' => 'private, max-age=86400, immutable',
            'Content-Type' => str_ends_with($file, '.webm') ? 'video/webm' : 'video/mp4',
            'X-Content-Type-Options' => 'nosniff',
        ])->setPrivate();
    }

    private function library(int $branch): Builder
    {
        return DB::table('commercials')->where('branch_id', $branch)->whereNull('archived_at');
    }
}
