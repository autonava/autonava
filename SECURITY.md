# Security policy

AutoNava is experimental software. Do not use this alpha to automate sensitive production transactions or handle regulated data without your own security assessment.

## Reporting a vulnerability

Please do not disclose exploitable vulnerabilities in public issues. Use GitHub's private vulnerability reporting feature for this repository:

https://github.com/autonava/autonava/security/advisories/new

Include affected version/commit, environment, reproduction steps and potential impact. Do not include real credentials, cookies, customer records or other secrets.

## Security design notes

- Keep Chrome's remote debugging endpoint bound to loopback.
- Use a fresh temporary browser profile for each launched instance.
- Close the browser process and remove its temporary profile on shutdown.
- Never store passwords or session tokens in workflow JSON.
- Recorder output should redact password, payment-card and one-time-code fields.
- Treat arbitrary page evaluation as trusted-code-only functionality.

A formal security audit has not been completed.
