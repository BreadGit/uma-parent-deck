#!/usr/bin/env bash
# Runs a command with GitHub Actions workflow commands turned off for its output, so text it prints from a data source
# cannot act as one. Exits with the command's status.
token="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
echo "::stop-commands::$token"
"$@"
status=$?
echo "::$token::"
exit "$status"
