"""Tunable constants from docs/SPEC.md. Starting values, not results."""
# ingest
POSITION_TTL_S = 2 * 24 * 3600   # ticks are kept for replays, then expire
MAX_BATCH = 2500            # positions per ingest call: the whole simulated stretch fits in one
MAX_CONNECTED = 50          # connected vehicles per call (spec: about 40): each goes to the paid tracker
MAX_CLOCK_SKEW_MS = 600_000 # a position time further than this from the server clock is rejected
LOCK_LEASE_S = 30           # one sender at a time: a live run's lock lapses this long after its last send
LOCK_MAX_S = 20 * 60        # and one visitor's live run lasts at most this long, so others get a turn
STATE_MAX_AGE_MS = 30_000   # a previous tick older than this is not used for detection (simulator was paused)

# placing vehicles on the road
MAX_OFFSET_M = 60           # further than this from both carriageways: not on the expressway
HEADING_MIN_KMH = 10        # below this heading is unreliable: keep the last confident carriageway

# detection
HIGHWAY_KMH = 50            # a first stop is a drop from above this ...
STOP_KMH = 5                # ... to below this, for 2 reports in a row
STOP_LOOKBACK_MS = 60_000   # how far back "above 50" may be
CONFIRM_RADIUS_M = 300      # a second stopped vehicle this close confirms
CONFIRM_AFTER_MS = 60_000   # or the first one not moving for this long
JOIN_M = 500                # a stop within span + this joins the incident

# queue and zone
QUEUED_KMH = 15             # below this a vehicle is in the queue: never warn it
QUEUE_GAP_M = 150           # walk back through slow vehicles while each gap is under this
APPROACH_FROM_M, APPROACH_TO_M = 1000, 3000   # median speed of vehicles this far behind the tail
DEFAULT_APPROACH_KMH = 80
WARN_LEAD_S = 60            # target warning time T
LOOP_S = 10                 # zone recompute interval
TTQ_LOOKAHEAD_S = WARN_LEAD_S + LOOP_S  # so a fast vehicle is warned >= T even if it just missed a loop
ZONE_PAST_TAIL_M = 50
ZONE_MIN_M, ZONE_MAX_M = 1000, 8000
ZONE_HALF_WIDTH_M = 10      # strip half-width; must stay under half the carriageway separation
GEOFENCE_MOVE_M = 200       # only update the geofence if its start moved more than this

# close
FLOW_WINDOW_M = 200         # "at the incident point"
CLEAR_KMH = 30
CLEAR_AFTER_MS = 120_000    # flowing this long -> clearing
CLOSE_AFTER_MS = 300_000    # clearing this long -> closed
MAX_OPEN_MS = 2 * 3600_000  # hard cap
STALE_CLOSE_MS = 120_000    # no positions at all for this long: close (simulator stopped), so reruns start clean
