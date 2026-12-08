#!/usr/bin/env bash
# scripts/security.sh - Fail on known dependency vulnerabilities

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

cd "$PROJECT_ROOT"

echo "=== Dependency Security Audit ==="
npm audit --audit-level=moderate
echo "✓ Dependency security audit passed"
