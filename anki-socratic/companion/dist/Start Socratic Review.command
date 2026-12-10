#!/bin/bash
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
echo "Starting Socratic Review (Zero-API AI Bridge + Phone Server)..."
node "./socratic-bridge.mjs"
