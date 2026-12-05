# scripts/k6

`steady.js`: a k6 script that sends a constant request rate to `TARGET` for `DURATION` (#69). Any response that is not 2xx, and any connection error or timeout, counts as a failure; the last line of output is `RESULT {json}`. It is run by `scripts/rollout-no-drop.sh`, as a Job inside the cluster through `../lib/k6-job.sh`, while the API rolls out.
