<?php

$field = fn (string $label, string $type = 'text', bool $required = false, array $options = []) => compact('label', 'type', 'required', 'options');
$service = fn (string $name, string $prefix, string $description, array $stages, array $fields = []) => compact('name', 'prefix', 'description', 'stages', 'fields');

return [
    'banking' => [
        'name' => 'Banking & finance',
        'description' => 'Teller transactions, account opening, and account assistance.',
        'services' => [
            $service('Deposit', 'DEP', 'Deposit cash or a check.', ['Teller service' => ['Teller 1', 'Teller 2']], [
                $field('Account number', 'digits', true),
                $field('Deposit method', 'select', true, ['Cash', 'Check']),
                $field('Check number (if paying by check)', 'digits'),
            ]),
            $service('Withdrawal', 'WDR', 'Withdraw funds with teller assistance.', ['Teller service' => ['Teller 1', 'Teller 2']]),
            $service('Account opening', 'ACT', 'Get help opening an account.', ['Initial review' => ['Client Services'], 'Account setup' => ['Accounts Desk']]),
            $service('Account assistance', 'ACC', 'Ask about an account, card, or statement.', ['Client assistance' => ['Client Services']], [
                $field('Assistance needed', 'select', false, ['Account', 'Card', 'Statement', 'Other']),
            ]),
        ],
    ],
    'logistics' => [
        'name' => 'Logistics & courier',
        'description' => 'Parcel drop-off, shipment pickup, and tracking support.',
        'services' => [
            $service('Send a parcel', 'SND', 'Book and hand over an outgoing parcel.', ['Booking' => ['Shipping Desk'], 'Parcel acceptance' => ['Acceptance 1', 'Acceptance 2']], [
                $field('Booking reference'),
            ]),
            $service('Pick up a parcel', 'PUP', 'Collect a parcel held at this branch.', ['Parcel release' => ['Pickup Desk']], [
                $field('Tracking number', 'text', true),
            ]),
            $service('Shipment support', 'TRK', 'Get help with tracking or a delivery concern.', ['Shipment assistance' => ['Shipping Desk', 'Pickup Desk']], [
                $field('Tracking number'),
            ]),
        ],
    ],
    'healthcare' => [
        'name' => 'Healthcare reception',
        'description' => 'Appointment check-in, walk-in registration, and billing.',
        'services' => [
            $service('Appointment check-in', 'APT', 'Check in for a scheduled visit.', ['Reception' => ['Reception 1', 'Reception 2']], [
                $field('Appointment reference'),
            ]),
            $service('Walk-in registration', 'REG', 'Register at reception and proceed to patient services.', ['Registration' => ['Reception 1', 'Reception 2'], 'Patient services' => ['Patient Services']]),
            $service('Billing', 'BIL', 'Ask about or settle a bill.', ['Billing' => ['Billing Desk']]),
        ],
    ],
    'government' => [
        'name' => 'Government & public services',
        'description' => 'Application intake, document release, and public inquiries.',
        'services' => [
            $service('Submit an application', 'APP', 'Submit an application for initial review.', ['Intake' => ['Intake 1', 'Intake 2'], 'Review' => ['Review Desk']], [
                $field('Application reference'),
            ]),
            $service('Document pickup', 'DOC', 'Collect a prepared document.', ['Release' => ['Release Desk']], [
                $field('Claim reference'),
            ]),
            $service('General inquiries', 'INF', 'Ask which service or counter you need.', ['Information' => ['Information Desk']]),
        ],
    ],
    'retail' => [
        'name' => 'Retail & customer service',
        'description' => 'Order collection, returns, exchanges, and general support.',
        'services' => [
            $service('Returns & exchanges', 'RET', 'Get help returning or exchanging an item.', ['Review' => ['Support 1', 'Support 2']], [
                $field('Order or receipt number'),
            ]),
            $service('Order pickup', 'ORD', 'Collect a prepared order.', ['Pickup' => ['Order Pickup']], [
                $field('Order number', 'text', true),
            ]),
            $service('Customer support', 'SUP', 'Ask about a product, order, or store service.', ['Support' => ['Support 1', 'Support 2']], [
                $field('Support needed', 'select', false, ['Product', 'Order', 'Store service', 'Other']),
            ]),
        ],
    ],
    'education' => [
        'name' => 'Education',
        'description' => 'Admissions, registrar requests, and student billing.',
        'services' => [
            $service('Admissions', 'ADM', 'Get help applying or enrolling.', ['Intake' => ['Admissions Desk'], 'Review' => ['Enrollment Desk']], [
                $field('Applicant reference'),
            ]),
            $service('Registrar requests', 'REC', 'Request or pick up a student record.', ['Registrar' => ['Registrar Desk']], [
                $field('Student reference'),
                $field('Request type', 'select', false, ['Transcript', 'Certificate', 'Record pickup', 'Other']),
            ]),
            $service('Fees & billing', 'FEE', 'Ask about or pay school fees.', ['Billing' => ['Cashier']]),
        ],
    ],
    'utilities' => [
        'name' => 'Utilities & telecom',
        'description' => 'Bill payments, new connections, and account support.',
        'services' => [
            $service('Bill payment', 'PAY', 'Pay a utility or telecom bill.', ['Payment' => ['Cashier 1', 'Cashier 2']], [
                $field('Bill reference'),
            ]),
            $service('New connection', 'CON', 'Request a connection or start a service application.', ['Application' => ['Applications Desk'], 'Verification' => ['Verification Desk']]),
            $service('Account support', 'SUP', 'Get help with billing, an existing service, or an outage.', ['Support' => ['Support Desk']], [
                $field('Support needed', 'select', false, ['Billing', 'Existing service', 'Outage', 'Other']),
            ]),
        ],
    ],
    'automotive' => [
        'name' => 'Automotive & service centers',
        'description' => 'Vehicle check-in, parts requests, and pickup.',
        'services' => [
            $service('Service check-in', 'CHK', 'Check in for service and meet an adviser.', ['Reception' => ['Reception Desk'], 'Service assessment' => ['Adviser 1', 'Adviser 2']], [
                $field('Appointment or booking reference'),
            ]),
            $service('Parts & inquiries', 'PRT', 'Ask about parts or workshop services.', ['Parts support' => ['Parts Desk']]),
            $service('Vehicle pickup', 'PKU', 'Collect a vehicle after service.', ['Release' => ['Release Desk']], [
                $field('Job order number'),
            ]),
        ],
    ],
    'hospitality' => [
        'name' => 'Hospitality',
        'description' => 'Front-desk arrivals, departures, and guest assistance.',
        'services' => [
            $service('Check-in', 'IN', 'Check in at the front desk.', ['Front desk' => ['Front Desk 1', 'Front Desk 2']], [
                $field('Booking reference'),
            ]),
            $service('Check-out', 'OUT', 'Check out or ask about a final bill.', ['Front desk' => ['Front Desk 1', 'Front Desk 2']], [
                $field('Room or booking reference'),
            ]),
            $service('Guest assistance', 'GST', 'Get help with your stay.', ['Guest service' => ['Guest Services']]),
        ],
    ],
];
