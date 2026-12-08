#!/usr/bin/env bash
set -euo pipefail

echo "🏛️  Checking TypeScript architecture with dependency-cruiser..."

npm run architecture

echo "✅ Architecture checks passed!"
