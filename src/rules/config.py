"""Tunable constants from docs/SPEC.md. Starting values, not results."""
QUEUED_KMH = 15          # below this a vehicle is already in the queue: never warn it
POSITION_TTL_S = 3 * 24 * 3600
MAX_BATCH = 1000         # positions per ingest call
