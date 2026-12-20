# Pan India coverage

The coverage envelope spans 6.5–37.5° N and 68–97.5° E. It includes the
mainland and island groups, and is not an exact national boundary.

The map loads a 0.2° tile around its centre. Panning or using the location
control changes the tile. The grid within each tile remains 24 by 24.
Visibility reports are stored by tile and source. Queries include adjacent
tiles within the report range, so reports across tile edges can contribute.
The original Patna landmark list remains available near Patna. Elsewhere the
report flow offers generic visibility bands until a local landmark dataset is
added.

Forecasts are fetched from Open-Meteo on demand at the tile centre and cached
for 30 minutes. If the provider is unavailable, the map can still use reports
and shows the no-forecast fallback. The scheduled refresh primes the Patna
tile only. Provider usage and AWS costs can rise with traffic.

Convoy positions, hazards and events are indexed by tile. Nearby lookups
include adjacent tiles and apply distance checks. Vehicle state is also
stored by vehicle ID for updates and cleanup. Existing position data expires
quickly; old hazards stored in the previous regional partition are not
included in the new tile queries. LIVE and SIM remain separate.

Deploy the backend and rebuild the frontend together. Existing Patna reports
are read from the old partition while they expire. This is a prototype.
The tile scheme reduces distant reads but has not been load tested at national
traffic levels. Forecasts are coarse and GPS does not establish lane-level
position. Convoy alerts are not a substitute for driving attention or vehicle
safety systems.
