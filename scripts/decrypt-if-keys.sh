#!/bin/sh
# Before `pnpm dev`: decrypts the shared secrets into .env.local when this checkout has their key
# (.env.keys, or DOTENV_PRIVATE_KEY_LOCAL), and otherwise leaves .env.local alone. WOW runs without
# them; Google, Discord, voice and push need their own (see the README).
if [ -f .env.keys ] || [ -n "$DOTENV_PRIVATE_KEY_LOCAL" ]; then
  exec pnpm --silent decrypt
fi
echo "No .env.keys: running without the shared secrets (Google, Discord, voice and push are off)."
