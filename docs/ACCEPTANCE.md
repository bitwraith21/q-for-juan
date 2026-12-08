# Local pilot acceptance

Verified on December 7, 2026 with Docker Desktop, PostgreSQL 16, pgBackRest, Redis, and Chrome.

| Check | Observed result |
| --- | --- |
| Build | TypeScript checking, Vite production build, and PHP syntax checks passed |
| Queue | Concurrent counters claimed distinct senior tickets before waiting regular tickets. Request replay returned the original ticket. A second claim at an occupied counter was rejected. |
| Workflow | An active senior ticket kept its number, priority, and original workflow after publication. It advanced to the original second stage and retained its number and priority on transfer. |
| Access | The operator was denied another branch, an unassigned counter, and another branch’s WebSocket channel. A paired TV could read public calls and could not issue tickets. |
| Browser | Desktop and mobile workspace, kiosk and TV pairing, workflow preview, reports, live TV call delivery, offline pause, and reconnect passed. |
| Local burst | 40 simultaneous issue requests returned 40 distinct ticket numbers. Observed p95 latency was 534 ms. |
| Full backup | The HQ IT backup job completed in 6.4 seconds. |
| Point-in-time recovery | The isolated restore and verification took 10.6 seconds. The deleted marker was present in the copy and remained deleted in the running pilot database. |
| Selected backup recovery | An isolated restore from a named backup completed in 8.4 seconds. |
| Offline recovery | A separate restore process verified a backup with networking disabled and no access to the live PostgreSQL data volume or socket. |

The selected test recovery point was December 7, 2026 at 4:34:19 PM Asia/Manila. The interval between that point and the simulated deletion was 1.9 seconds. One row created after the selected point was absent from the recovered copy. Verification also checked restored branch and workflow records, role counts, tickets, senior verification statuses, and audit history.

These measurements describe the local sample data and hardware. Production recovery time and allowable data loss require an exercise with the target database size, storage, network, off-site repository or managed provider, and cutover process. The branch pilot and load test against measured nationwide demand remain deployment acceptance steps.
