<?php

namespace App\Support;

use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class KioskForm
{
    public static function fields(?string $value): array
    {
        return $value ? json_decode($value, true, flags: JSON_THROW_ON_ERROR) : [];
    }

    public static function rules(): array
    {
        return [
            'fields' => 'present|array|list|max:20',
            'fields.*' => 'array:key,label,type,required,placeholder,options',
            'fields.*.key' => 'required|uuid|distinct',
            'fields.*.label' => 'required|string|max:80',
            'fields.*.type' => 'required|in:text,digits,select,date',
            'fields.*.required' => 'required|boolean',
            'fields.*.placeholder' => 'nullable|string|max:100',
            'fields.*.options' => 'nullable|array|list|max:30',
            'fields.*.options.*' => 'required|string|max:80',
        ];
    }

    public static function normalize(array $fields): array
    {
        return array_map(function (array $field) {
            $choices = $field['type'] === 'select' ? array_values(array_unique($field['options'] ?? [])) : [];
            if ($field['type'] === 'select' && $choices === []) {
                throw ValidationException::withMessages(['fields' => 'Add at least one choice for '.$field['label'].'.']);
            }

            return [
                'key' => $field['key'], 'label' => $field['label'], 'type' => $field['type'],
                'required' => (bool) $field['required'], 'placeholder' => $field['placeholder'] ?? '', 'options' => $choices,
            ];
        }, $fields);
    }

    public static function answers(array $fields, array $answers): array
    {
        if (array_diff(array_keys($answers), array_column($fields, 'key'))) {
            throw ValidationException::withMessages(['answers' => 'These fields have changed. Select the service again and review the form.']);
        }
        $rules = $attributes = [];
        foreach ($fields as $field) {
            $key = $field['key'];
            $rules[$key] = [$field['required'] ? 'required' : 'nullable', 'string', 'max:150'];
            $attributes[$key] = $field['label'];
            $specific = match ($field['type']) {
                'digits' => 'regex:/^[0-9]+$/D',
                'date' => 'date_format:Y-m-d',
                'select' => Rule::in($field['options']),
                default => null,
            };
            if ($specific !== null) {
                $rules[$key][] = $specific;
            }
        }
        $validated = Validator::make($answers, $rules, [], $attributes)->validate();
        $rows = [];
        foreach ($fields as $field) {
            $value = $validated[$field['key']] ?? null;
            if ($value !== null && $value !== '') {
                $rows[] = ['key' => $field['key'], 'label' => $field['label'], 'value' => $value];
            }
        }

        return $rows;
    }
}
